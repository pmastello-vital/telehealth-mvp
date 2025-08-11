require('dotenv').config();
const snowflake = require('snowflake-sdk');

const conn = snowflake.createConnection({
  account: process.env.SF_ACCOUNT,       // e.g. ws69395.ap-southeast-2  (not the full URL)
  username: process.env.SF_USER,
  password: process.env.SF_PASSWORD,
  warehouse: process.env.SF_WAREHOUSE,   // WH_MVP_XS
  role: process.env.SF_ROLE,             // ROLE_APP_RW
  database: 'TELEHEALTH_MVP',
  schema: 'CORE',
});

conn.connect((err) => {
  if (err) { console.error('Connect error:', err.message); process.exit(1); }
  conn.execute({
    sqlText: 'select current_warehouse(), current_database(), current_schema(), current_version()',
    complete: (e, stmt, rows) => {
      if (e) console.error('Query error:', e.message);
      else console.log(rows);
      conn.destroy();
    }
  });
});
