import 'dotenv/config';
import { db } from '../server/db.ts';

const rows = db.prepare('SELECT name, applied_at FROM migrations ORDER BY applied_at, name').all() as Array<{ name: string; applied_at: string }>;
console.log(JSON.stringify({ count: rows.length, migrations: rows }, null, 2));
