import { Queue, Worker } from "bullmq";
import * as cheerio from "cheerio";
import { pipeline } from "@xenova/transformers";
import prisma from "../db/db.mjs";
import { randomUUID } from "crypto";

const redisConnection = { host: 'redis', port: 6379, maxRetriesPerRequest: null };
const QUEUE_NAME = 'wiki-crawler-v3'; // Bumped version to start fresh

const crawlQueue = new Queue(QUEUE_NAME, { connection: redisConnection });

// 1. AI Model Singleton (Loads into RAM only once)
class VectorAI {
    static instance = null;
    static async getInstance() {
        if (this.instance === null) {
            console.log("[AI] Downloading Neural Network (This takes a minute on first run)...");
            // We use all-MiniLM-L6-v2 because it is incredibly fast and highly accurate for semantic search
            this.instance = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
            console.log("[AI] Neural Network loaded into memory.");
        }
        return this.instance;
    }
}

function normalizeUrl(rawUrl) {
    try {
        const urlObj = new URL(rawUrl, 'https://en.wikipedia.org');
        urlObj.hash = '';
        urlObj.search = '';
        return urlObj.href;
    } catch(e) {
        return null;
    }
}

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
            headers: { 'User-Agent': 'WikiCrawlerBot/2.0 (jabezjenadev@gmail.com)' },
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
                const urlObj = new URL(href, 'https://en.wikipedia.org');
                if (urlObj.hostname === 'en.wikipedia.org' && urlObj.pathname.startsWith('/wiki/')) {
                    const pageName = urlObj.pathname.replace('/wiki/', '');
                    if (!pageName.includes(':') && pageName !== 'Main_Page') {
                        urlObj.hash = '';
                        urlObj.search = '';
                        const cleanUrl = urlObj.href;
                        if (cleanUrl !== url) uniqueLinks.add(cleanUrl);
                    }
                }
            } catch(e) {}
        });

        $('script, style, nav, footer, .reference, .infobox, .mw-editsection, .navbox').remove();
        const content = $('p, h2, h3, li').text().replace(/\s+/g, ' ').trim();

        // 2. Text Truncation & Vector Generation
        // Slice text to roughly 500 words to stay within the AI's token limit
        const textToEmbed = content.substring(0, 2000); 
        
        const ai = await VectorAI.getInstance();
        const output = await ai(textToEmbed, { pooling: 'mean', normalize: true });
        
        // Convert the Tensor object into a standard Javascript Array
        const embeddingArray = Array.from(output.data);
        // Format for PostgreSQL vector insertion: '[0.1, -0.05, 0.3, ...]'
        const embeddingString = `[${embeddingArray.join(',')}]`;

        // Generate a unique ID manually since raw SQL bypasses Prisma's auto-generator
        const newId = randomUUID();
        // 3. Raw SQL Upsert to handle the pgvector type
        await prisma.$executeRawUnsafe(`
            INSERT INTO "Article" (id,url, title, content, embedding)
            VALUES ($1, $2, $3, $4, $5::vector)
            ON CONFLICT (url) DO UPDATE 
            SET title = EXCLUDED.title, 
                content = EXCLUDED.content, 
                embedding = EXCLUDED.embedding;
        `, newId, url, title, content, embeddingString);

        if (uniqueLinks.size > 0) {
            const bulkJobs = Array.from(uniqueLinks).map(link => ({
                name: 'crawl',
                data: { url: link }
            }));
            await crawlQueue.addBulk(bulkJobs);
        }

        console.log(`[SAVED] ${title} | Vector: 384-dimensions created.`);

    } catch (error) {
        console.error(`[FAILED] ${url}: ${error.message}`);
    }
}, { 
    connection: redisConnection,
    concurrency: 1 // Lowered to 1 because neural networks consume heavy CPU
});

worker.on('failed', (job, err) => {
    console.log(`Job failed for ${job.data?.url || 'unknown'}: ${err.message}`);
});