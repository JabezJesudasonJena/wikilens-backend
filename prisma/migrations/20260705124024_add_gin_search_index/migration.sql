-- 1. Add a new column that automatically generates and stores the mathematical text vectors
ALTER TABLE "Article" 
ADD COLUMN search_vector tsvector 
GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') || 
    setweight(to_tsvector('english', coalesce(content, '')), 'B')
) STORED;

-- 2. Create the GIN Inverted Index on this new column
CREATE INDEX article_search_idx ON "Article" USING GIN (search_vector);