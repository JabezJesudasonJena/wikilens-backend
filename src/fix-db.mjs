import prisma from './db/db.mjs';

async function fixDatabase() {
    try {
        console.log("Applying vector column...");
        await prisma.$executeRawUnsafe(`
            ALTER TABLE "Article" 
            ADD COLUMN IF NOT EXISTS search_vector tsvector 
            GENERATED ALWAYS AS (
                setweight(to_tsvector('english', coalesce(title, '')), 'A') || 
                setweight(to_tsvector('english', coalesce(content, '')), 'B')
            ) STORED;
        `);
        
        console.log("Applying GIN Index...");
        await prisma.$executeRawUnsafe(`
            CREATE INDEX IF NOT EXISTS article_search_idx ON "Article" USING GIN (search_vector);
        `);
        
        console.log("Database successfully patched.");
    } catch (error) {
        console.error("Failed to patch database:", error.message);
    } finally {
        await prisma.$disconnect();
        process.exit(0);
    }
}

fixDatabase();