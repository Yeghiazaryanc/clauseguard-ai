-- Enable pgvector extension for 768-dim HNSW similarity search
CREATE EXTENSION IF NOT EXISTS vector;

-- Create dedicated non-superuser, non-bypass-RLS runtime role idempotently
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user
      LOGIN
      PASSWORD 'app_password'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOBYPASSRLS;
  END IF;
END
$$;

-- Baseline runtime permissions (DML only, never DDL/owner)
GRANT CONNECT ON DATABASE clauseguard TO app_user;
GRANT USAGE ON SCHEMA public TO app_user;

-- Auto-grant DML on all future tables/sequences created by Drizzle migrations (running as postgres)
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_user;