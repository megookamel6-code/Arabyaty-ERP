import type { PoolClient } from 'pg';
import type { AuthRequest } from './auth.js';

export async function writeAudit(client: PoolClient,req: AuthRequest,input:{action:string;module:string;recordType?:string;recordId?:string|null;oldValues?:unknown;newValues?:unknown;reason?:string|null;result?:'success'|'failure'|'denied';branchId?:string|null}) {
  await client.query(`INSERT INTO audit_logs(actor_user_id,action,module,record_type,record_id,old_values,new_values,reason,result,ip_address,user_agent,branch_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[
    req.auth?.userId??null,input.action,input.module,input.recordType??null,input.recordId??null,
    input.oldValues==null?null:JSON.stringify(input.oldValues),input.newValues==null?null:JSON.stringify(input.newValues),
    input.reason??null,input.result??'success',req.ip??null,String(req.headers['user-agent']||'').slice(0,500)||null,input.branchId??null
  ]);
}

export async function writeAuditOutside(req:AuthRequest,input:Parameters<typeof writeAudit>[2]) {
  const client=(await import('./db/pool.js')).pool;
  await client.query(`INSERT INTO audit_logs(actor_user_id,action,module,record_type,record_id,old_values,new_values,reason,result,ip_address,user_agent,branch_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[
    req.auth?.userId??null,input.action,input.module,input.recordType??null,input.recordId??null,
    input.oldValues==null?null:JSON.stringify(input.oldValues),input.newValues==null?null:JSON.stringify(input.newValues),
    input.reason??null,input.result??'success',req.ip??null,String(req.headers['user-agent']||'').slice(0,500)||null,input.branchId??null
  ]);
}
