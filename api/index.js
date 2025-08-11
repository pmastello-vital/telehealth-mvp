import 'dotenv/config';
import express from 'express';
import { WebSocketServer } from 'ws';
import snowflake from 'snowflake-sdk';

const app = express();
app.use(express.json());

const conn = snowflake.createConnection({
  account: process.env.SNOWFLAKE_ACCOUNT,
  username: process.env.SNOWFLAKE_USER,
  password: process.env.SNOWFLAKE_PASSWORD,
  warehouse: process.env.SNOWFLAKE_WAREHOUSE,
  database: process.env.SNOWFLAKE_DATABASE,
  schema: process.env.SNOWFLAKE_SCHEMA
});
conn.connect(err => { if (err) console.error('SF connect error', err); });

function q(sql, binds=[]) {
  return new Promise((resolve,reject)=>{
    conn.execute({sqlText: sql, binds, complete: (err,stmt,rows)=> err?reject(err):resolve(rows)});
  });
}

// --- Endpoints per spec ---
app.post('/patients', async (req,res)=>{
  const {givenName,familyName,dob,email} = req.body;
  await q(`insert into PATIENT(GIVEN_NAME,FAMILY_NAME,DOB,EMAIL) values(?,?,?,?)`, [givenName,familyName,dob,email]);
  res.status(201).end();
});

app.post('/intakes', async (req,res)=>{
  const {patientId, responsesJson} = req.body;
  await q(`insert into INTAKE_RESPONSE(PATIENT_ID, RESPONSES_JSON) values(?, parse_json(?))`, [patientId, JSON.stringify(responsesJson)]);
  // Run AISQL: Intake -> Summary (writes AI_ARTIFACT on the fly or just return OUT_JSON)
  const rows = await q(`
with i as (
  select RESPONSES_JSON from INTAKE_RESPONSE where PATIENT_ID=? 
  qualify row_number() over (order by SUBMITTED_AT desc)=1
)
select ai_complete(
  model => 'snowflake-arctic',
  prompt => 'Summarize dietetics intake for clinician. JSON keys: summary, red_flags[]. <intake>'||to_varchar(i.RESPONSES_JSON)||'</intake>',
  response_format => parse_json('{"type":"json","schema":{"type":"object","properties":{"summary":{"type":"string"},"red_flags":{"type":"array","items":{"type":"string"}}}}}')
) as OUT_JSON;`, [patientId]);
  await q(`insert into AI_ARTIFACT(ENCOUNTER_ID,KIND,OUTPUT_OBJ) 
           select ENCOUNTER_ID,'SUMMARY', parse_json(?) from ENCOUNTER where PATIENT_ID=? order by START_TS desc limit 1`,
           [JSON.stringify(rows[0].OUT_JSON), patientId]);
  res.status(201).json(rows[0].OUT_JSON);
});

app.post('/encounters', async (req,res)=>{
  const {patientId} = req.body;
  const rows = await q(`insert into ENCOUNTER(PATIENT_ID) values(?)`, [patientId]);
  res.status(201).end();
});

app.post('/transcript', async (req,res)=>{
  const {encounterId, lines} = req.body; // lines: [{speaker, text}]
  const now = new Date().toISOString();
  for (const l of lines) {
    await q(`insert into TRANSCRIPT_SEGMENT(ENCOUNTER_ID, TS_END, SPEAKER, TEXT) values(?,?,?,?)`,
      [encounterId, now, l.speaker||'PATIENT', l.text]);
  }
  res.status(204).end();
});

app.post('/notes', async (req,res)=>{
  const {encounterId, text} = req.body;
  await q(`insert into NOTE(ENCOUNTER_ID, TEXT) values(?,?)`, [encounterId, text]);
  res.status(204).end();
});

// Pull “rolling summary + questions” every call
app.get('/artifacts/latest', async (req,res)=>{
  const {encounterId} = req.query;
  const rows = await q(`
with u as (
  select TEXT from TRANSCRIPT_SEGMENT where ENCOUNTER_ID=? and TS_END>=dateadd(minute,-5,current_timestamp())
  union all
  select TEXT from NOTE where ENCOUNTER_ID=? and TS>=dateadd(minute,-5,current_timestamp())
)
select 
  ai_summarize_agg(TEXT) as ROLLING_SUMMARY,
  ai_complete(model=>'snowflake-arctic', 
              prompt=>'From this consult excerpt, propose 5 concise follow-up questions (bullet list). <text>'|| listagg(TEXT,'\n') ||'</text>') as QUESTIONS
from u;`, [encounterId, encounterId]);
  // Also draft a plan
  const plan = await q(`
with ctx as (
  select (select RESPONSES_JSON from INTAKE_RESPONSE where PATIENT_ID=(select PATIENT_ID from ENCOUNTER where ENCOUNTER_ID=? ) order by SUBMITTED_AT desc limit 1) as intake,
         (select ai_summarize_agg(TEXT) from TRANSCRIPT_SEGMENT where ENCOUNTER_ID=? ) as convo
)
select ai_complete(
  model=>'mistral-large2',
  prompt=>'Create a short SMART care plan for lifestyle coaching. JSON keys: goals[], actions[], follow_up_weeks. <context>'||to_varchar(ctx)||'</context>',
  response_format=>parse_json('{"type":"json","schema":{"type":"object","properties":{"goals":{"type":"array"},"actions":{"type":"array"},"follow_up_weeks":{"type":"integer"}}}}')
) as PLAN_JSON;`, [encounterId, encounterId]);
  const body = { summary: rows[0].ROLLING_SUMMARY, questions: rows[0].QUESTIONS, plan: plan[0].PLAN_JSON };
  res.json(body);
});

const server = app.listen(process.env.PORT||4000, ()=> console.log('API on 4000'));

const wss = new WebSocketServer({ server });
wss.on('connection', (ws)=>{
  const timer = setInterval(async ()=>{
    // naive broadcast of latest artifacts (front end will pass encounterId in first message)
    ws.send(JSON.stringify({type:'ping'}));
  }, 5000);
  ws.on('close', ()=> clearInterval(timer));
});
