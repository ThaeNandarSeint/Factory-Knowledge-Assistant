-- 005: assistant_ro — the role the text-to-SQL executor connects as.
-- Defense in depth: even if guard.ts were bypassed, this role can only
-- SELECT the four curated views, in read-only transactions, for at most 5s.
--
-- The password comes from the ASSISTANT_RO_PASSWORD env var of the postgres
-- container (psql \getenv), falling back to a dev default.

\getenv ro_password ASSISTANT_RO_PASSWORD
\if :{?ro_password}
\else
  \set ro_password assistant_ro_dev
\endif

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'assistant_ro') THEN
    CREATE ROLE assistant_ro LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
  END IF;
END
$$;

SELECT format('ALTER ROLE assistant_ro PASSWORD %L', :'ro_password') \gexec

-- Session defaults enforced server-side for every assistant_ro connection.
ALTER ROLE assistant_ro SET statement_timeout = '5s';
ALTER ROLE assistant_ro SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE assistant_ro SET default_transaction_read_only = on;
ALTER ROLE assistant_ro SET search_path = factory;
ALTER ROLE assistant_ro CONNECTION LIMIT 10;

-- Start from nothing, then allowlist.
REVOKE ALL ON SCHEMA public    FROM assistant_ro;
REVOKE ALL ON SCHEMA knowledge FROM PUBLIC;
REVOKE ALL ON SCHEMA knowledge FROM assistant_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA knowledge FROM assistant_ro;
REVOKE ALL ON ALL TABLES IN SCHEMA factory   FROM assistant_ro;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

GRANT USAGE ON SCHEMA factory TO assistant_ro;
GRANT SELECT ON
  factory.v_fpy_daily,
  factory.v_defects,
  factory.v_station_throughput,
  factory.v_unit_history
TO assistant_ro;

-- Sleep functions are a classic DoS / timing-probe vector; nobody here needs them.
REVOKE EXECUTE ON FUNCTION pg_sleep(double precision)   FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION pg_sleep_for(interval)        FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION pg_sleep_until(timestamptz)   FROM PUBLIC;
