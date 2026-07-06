import { Queue } from "bullmq";

const redisConnection = {
    host: 'redis',
    port: 6379,
    maxRetriesPerRequest: null
}

const crawlQueue = new Queue('wiki-crawler-v3', { connection: redisConnection });

async function seed() {
    const seedUrl = 'https://en.wikipedia.org/wiki/Algorithm';
    console.log(`Pushing seed URL to queue: ${seedUrl}`);
    await crawlQueue.add('crawl', { url: seedUrl });
    console.log('Seed job added successfully.');
    await crawlQueue.close();
    process.exit(0);
}

seed().catch(console.error);