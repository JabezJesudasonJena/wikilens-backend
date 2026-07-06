import express from "express";
import prisma from "./db/db.mjs"
import cors from "cors";

const app = express();
const port = 5000;

app.use(express.json())
app.use(cors())

app.get("/", async (req, res) => {
    return res.status(200).json({
        msg: "Server is runnning !"
    })
})

app.get("/search", async (req, res) => {
    const {q, page =1} = req.query;

    if(!q || typeof q!=='string'){
        return res.status(400).json({
            error: 'A search query (q) is required'
        })
    }

    const limit = 10;
    const offset = (Math.max(1, parseInt(page)) - 1) * limit;


    try {
        console.time('IndexedSearch');
        const results = await prisma.$queryRaw`
            SELECT 
                title, 
                url, 
                LEFT(content, 250) as snippet,
                ts_rank(search_vector, websearch_to_tsquery('english', ${q})) as rank
            FROM "Article"
            WHERE search_vector @@ websearch_to_tsquery('english', ${q})
            ORDER BY rank DESC
            LIMIT ${limit}
            OFFSET ${offset};
        `
        
        const countResult = await prisma.$queryRaw`
            SELECT COUNT(*)::int as total
            FROM "Article"
            WHERE search_vector @@ websearch_to_tsquery('english', ${q});
        `
        console.timeEnd('IndexedSearch')

        res.json({
            query: q,
            page: parseInt(page),
            totalResults: countResult[0].total,
            results: results
        });
        
    } catch (error) {
        console.error('Search Error:',error);
        res.status(500).json({
            error: 'Internal server Error '
        })
    }
})


app.listen(port, ()=> {
    console.log("Server is running at", port);
})
