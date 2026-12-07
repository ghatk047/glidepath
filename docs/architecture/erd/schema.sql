-- Read-only metadata dump that feeds build_erd.py (tables, columns, keys, foreign keys, views).
select json_build_object(
'tables',(select json_agg(json_build_object('s',n.nspname,'t',c.relname,'rls',c.relrowsecurity,'cols',(select json_agg(json_build_object('n',a.attname,'y',format_type(a.atttypid,a.atttypmod),'nn',a.attnotnull) order by a.attnum) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
 'pk',(select json_agg(a.attname) from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=c.oid and i.indisprimary),
 'uq',(select json_agg(pg_get_constraintdef(o.oid)) from pg_constraint o where o.conrelid=c.oid and o.contype='u')) order by n.nspname,c.relname)
 from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and not c.relispartition and n.nspname in ('public','pgboss')),
'fks',(select json_agg(json_build_object('from',c.relname,'fs',n.nspname,'to',r.relname,'ts',rn.nspname,'cols',(select json_agg(a.attname order by k.i) from unnest(o.conkey) with ordinality k(n,i) join pg_attribute a on a.attrelid=o.conrelid and a.attnum=k.n),'ref',(select json_agg(a.attname order by k.i) from unnest(o.confkey) with ordinality k(n,i) join pg_attribute a on a.attrelid=o.confrelid and a.attnum=k.n),'del',o.confdeltype) order by c.relname,o.conname)
 from pg_constraint o join pg_class c on c.oid=o.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class r on r.oid=o.confrelid join pg_namespace rn on rn.oid=r.relnamespace where o.contype='f' and n.nspname in ('public','pgboss') and not c.relispartition),
'views',(select json_agg(viewname) from pg_views where schemaname='public'));
