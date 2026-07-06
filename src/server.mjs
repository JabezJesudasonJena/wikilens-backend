import express from 'express';
import cors from 'cors';
import { Queue } from 'bullmq';
import prisma from './db/db.mjs';

const app = express();
app.use(cors());
app.use(express.json());

const redisConnection = { host: 'redis', port: 6379, maxRetriesPerRequest: null };
const crawlQueue = new Queue('wiki-crawler-v2', { connection: redisConnection });

app.get('/search', async (req, res) => {
    const { q } = req.query;

    if (!q || typeof q !== 'string') {
        return res.status(400).json({ error: 'A search query (q) is required.' });
    }

    try {
        console.log(`[API] Searching for: "${q}"`);

        // FIXED: Using the pre-calculated search_vector column for instant results
        const results = await prisma.$queryRaw`
            SELECT 
                title, 
                url, 
                ts_headline(
                    'english', 
                    content, 
                    websearch_to_tsquery('english', ${q}), 
                    'MaxWords=35, MinWords=15, StartSel=<b>, StopSel=</b>'
                ) as snippet,
                ts_rank(search_vector, websearch_to_tsquery('english', ${q})) as rank
            FROM "Article"
            WHERE search_vector @@ websearch_to_tsquery('english', ${q})
            ORDER BY rank DESC
            LIMIT 10;
        `;

        if (results.length === 0) {
            console.log(`[API] Cache Miss. Dispatching worker for: "${q}"`);
            
            const formattedTopic = q.trim().replace(/\s+/g, '_');
            const targetUrl = `https://en.wikipedia.org/wiki/${formattedTopic}`;

            await crawlQueue.add('crawl', { url: targetUrl });

            return res.status(202).json({
                status: "crawling",
                message: `No results found in database. Dispatched crawler to ${targetUrl}`,
                targetUrl: targetUrl,
                results: []
            });
        }

        // FIXED: Added the required response block for when data is actually found
        console.log(`[API] Cache Hit. Found ${results.length} results.`);
        return res.status(200).json({
            status: "success",
            query: q,
            results: results
        });

    } catch (error) {
        console.error('[API Error]:', error);
        res.status(500).json({ error: 'Internal server error during search execution.' });
    }
});

// Fixed port mapping to match console log
app.listen(3001, '0.0.0.0', () => {
    console.log(`Search Engine API running on port 3001`);
});