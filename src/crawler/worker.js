import { Queue, Worker } from "bullmq";
import * as cheerio from "cheerio";
import prisma from "../db/db.mjs";

const redisConnection = { host: 'redis', port: 6379, maxRetriesPerRequest: null };
const QUEUE_NAME = 'wiki-crawler-v2';

const crawlQueue = new Queue(QUEUE_NAME, { connection: redisConnection });

const worker = new Worker(QUEUE_NAME, async job => {
    const { url } = job.data;

    try {
        await prisma.visitedUrl.create({ data: { url } });
    } catch (error) {
        if (error.code === 'P2002') return; 
        throw error; 
    }

    console.log(`[CRAWLING] ${url}`);

    try {
        const response = await fetch(url, { 
            headers: { 'User-Agent': 'WikiCrawlerBot/1.0 (jabezjenadev@gmail.com)' },
            signal: AbortSignal.timeout(8000)
        });

        if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);

        const html = await response.text();
        const $ = cheerio.load(html);
        const title = $('title').text().replace(' - Wikipedia', '').trim();

        const uniqueLinks = new Set();
        
        $('a').each((i, element) => {
            const href = $(element).attr('href');
            if (!href) return;
            
            try {
                // 1. Force the href into a standard URL object. 
                // This resolves "./Path" and "/wiki/Path" perfectly against the base URL.
                const urlObj = new URL(href, 'https://en.wikipedia.org');
                
                // 2. Strict validation using native URL properties
                if (urlObj.hostname === 'en.wikipedia.org' && urlObj.pathname.startsWith('/wiki/')) {
                    const pageName = urlObj.pathname.replace('/wiki/', '');
                    
                    if (!pageName.includes(':') && pageName !== 'Main_Page') {
                        // Strip fragments/queries and get the final clean string
                        urlObj.hash = '';
                        urlObj.search = '';
                        const cleanUrl = urlObj.href;
                        
                        // Prevent self-looping
                        if (cleanUrl !== url) {
                            uniqueLinks.add(cleanUrl);
                        }
                    }
                }
            } catch(e) {
                // Silently ignore any malformed hrefs (like 'javascript:void(0)')
            }
        });

        $('script, style, nav, footer, .reference, .infobox, .mw-editsection, .navbox').remove();
        const content = $('p, h2, h3, li').text().replace(/\s+/g, ' ').trim();

        await prisma.article.upsert({
            where: { url },
            update: {}, 
            create: { url, title, content }
        });

        if (uniqueLinks.size > 0) {
            const bulkJobs = Array.from(uniqueLinks).map(link => ({
                name: 'crawl',
                data: { url: link }
            }));
            await crawlQueue.addBulk(bulkJobs);
        }

        console.log(`[SAVED] ${title} | Found ${uniqueLinks.size} new unique links.`);

    } catch (error) {
        console.error(`[FAILED] ${url}: ${error.message}`);
    }
}, { 
    connection: redisConnection,
    concurrency: 2 
});

worker.on('failed', (job, err) => {
    console.log(`Job failed for ${job.data?.url || 'unknown'}: ${err.message}`);
});