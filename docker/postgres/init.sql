-- Enable pgvector extension on database initialization.
-- Runs automatically on first container start via docker-entrypoint-initdb.d.
CREATE EXTENSION IF NOT EXISTS vector;