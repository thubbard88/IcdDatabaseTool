set client_encoding = 'UTF8';
begin isolation level read committed;
set local search_path = pg_catalog, pg_temp;
set local row_security = off;

<<< form-1.sql >>>
<<< form-2.sql >>>
<<< form-3.sql >>>
<<< form-4.sql >>>
<<< form-5.sql >>>
commit;
