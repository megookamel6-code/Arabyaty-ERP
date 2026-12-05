import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer as createViteServer } from 'vite';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: new URL('../../../.env', import.meta.url) });
const enabled = process.env.RUN_PHASE1_ACCEPTANCE === '1';
const appUrl = new URL(process.env.DATABASE_URL || 'postgres://arabyaty_test_app@127.0.0.1:55432/arabyaty_test');
const adminUrl = new URL(process.env.TEST_ADMIN_DATABASE_URL || 'postgres://arabyaty_test_admin@127.0.0.1:55432/arabyaty_test');
function requireTestDatabase(url: URL) {
  assert.equal(url.pathname, '/arabyaty_test', 'integration tests may only use arabyaty_test');
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname), 'integration tests require a loopback PostgreSQL host');
  assert.equal(url.port, '55432', 'integration tests require the isolated PostgreSQL port');
}
if(enabled){requireTestDatabase(appUrl);requireTestDatabase(adminUrl);}
process.env.JWT_SECRET = randomBytes(48).toString('base64url');
process.env.JWT_EXPIRES_IN = '2h';

const { Pool } = pg;
const adminDb = new Pool({ connectionString: adminUrl.toString(), max: 6 });
const passwords = new Map<string,string>();
const runId = randomBytes(5).toString('hex');
const email = (kind:string) => `phase1-${kind}-${runId}@test.invalid`;
const newPassword = () => `${randomBytes(32).toString('base64url')}aA7!`;
const repoRoot = path.resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const migrationDir = path.join(repoRoot,'apps','api','migrations');
const migrationsBeforeFoundation = [
  '001_initial.sql','002_orders_customers_products.sql','003_customer_portal_pricing.sql',
  '004_pricing_audit.sql','005_customer_phone_and_price_snapshot.sql',
  '006_distribution_operations.sql','007_distribution_vehicle_validity.sql'
];

async function prepareDatabase() {
  const state = await adminDb.query("SELECT to_regclass('public.schema_migrations') AS ledger");
  const fresh = !state.rows[0].ledger;
  if (fresh) {
    await adminDb.query('CREATE TABLE schema_migrations(name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    for (const migration of migrationsBeforeFoundation) {
      const client = await adminDb.connect();
      try {
        await client.query('BEGIN');
        await client.query(await readFile(path.join(migrationDir,migration),'utf8'));
        await client.query('INSERT INTO schema_migrations(name) VALUES($1)',[migration]);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    }
  }

  const legacy = await createLegacyAccounts(fresh);
  if (fresh) {
    const client = await adminDb.connect();
    try {
      await client.query('BEGIN');
      await client.query(await readFile(path.join(migrationDir,'008_erp_foundation.sql'),'utf8'));
      await client.query("INSERT INTO schema_migrations(name) VALUES('008_erp_foundation.sql')");
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  } else {
    const applied = await adminDb.query("SELECT 1 FROM schema_migrations WHERE name='008_erp_foundation.sql'");
    assert.equal(applied.rowCount,1,'arabyaty_test must already have migration 008 applied');
  }

  await adminDb.query(`GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO arabyaty_test_app`);
  await adminDb.query(`GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO arabyaty_test_app`);
  return legacy;
}

async function createLegacyAccounts(preFoundation:boolean) {
  const adminPassword=newPassword(),driverPassword=newPassword(),customerPassword=newPassword();
  const adminHash=await bcrypt.hash(adminPassword,4),driverHash=await bcrypt.hash(driverPassword,4),customerHash=await bcrypt.hash(customerPassword,4);
  const ids={admin:randomUUID(),driverUser:randomUUID(),driver:randomUUID(),customerUser:randomUUID(),customer:randomUUID()};
  await adminDb.query(`INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,'Synthetic Legacy Admin',$2,$3,'admin')`,[ids.admin,email('admin'),adminHash]);
  await adminDb.query(`INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,'Synthetic Legacy Driver',$2,$3,'driver')`,[ids.driverUser,email('driver'),driverHash]);
  await adminDb.query(`INSERT INTO drivers(id,user_id,phone,license_number,custody_balance) VALUES($1,$2,$3,'TEST-LICENSE',0)`,[ids.driver,ids.driverUser,`+2010${randomBytes(4).toString('hex').slice(0,8)}`]);
  await adminDb.query(`INSERT INTO users(id,full_name,email,password_hash,role) VALUES($1,'Synthetic Legacy Customer',$2,$3,'customer')`,[ids.customerUser,email('customer'),customerHash]);
  if (preFoundation) {
    await adminDb.query(`INSERT INTO customers(id,user_id,name,phone,email,address) VALUES($1,$2,'Synthetic Customer',$3,$4,'Test address')`,[ids.customer,ids.customerUser,`+2011${randomBytes(4).toString('hex').slice(0,8)}`,email('customer')]);
  } else {
    await adminDb.query(`INSERT INTO customers(id,user_id,name,phone,email,address) VALUES($1,$2,'Synthetic Customer',$3,$4,'Test address')`,[ids.customer,ids.customerUser,`+2011${randomBytes(4).toString('hex').slice(0,8)}`,email('customer')]);
    for (const [userId,code] of [[ids.admin,'admin'],[ids.admin,'super_admin'],[ids.driverUser,'driver'],[ids.customerUser,'customer']])
      await adminDb.query(`INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code=$2 ON CONFLICT DO NOTHING`,[userId,code]);
  }
  passwords.set(email('admin'),adminPassword);passwords.set(email('driver'),driverPassword);passwords.set(email('customer'),customerPassword);
  return ids;
}

type ApiResult={status:number;body:any};
let base='';
async function api(route:string,token?:string,method='GET',body?:unknown):Promise<ApiResult>{
  const response=await fetch(`${base}${route}`,{method,headers:{...(token?{authorization:`Bearer ${token}`}:{ }),'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const text=await response.text();let data:any=null;try{data=text?JSON.parse(text):null;}catch{data=text;}
  return {status:response.status,body:data};
}
async function login(address:string,pass:string){const r=await api('/auth/login',undefined,'POST',{email:address,password:pass});return r;}
async function createRole(token:string,code:string,name:string,scope='assigned_branch'){
  const created=await api('/roles',token,'POST',{code,name,dataScope:scope});assert.equal(created.status,201,JSON.stringify(created.body));
  return created.body as {id:string;code:string};
}
async function permissions(token:string,roleId:string,grants:Array<{code:string;scope:'assigned_branch'|'all_company'|'own_records'|'assigned_records'}>){
  const result=await api(`/roles/${roleId}/permissions`,token,'PUT',{permissions:grants});assert.equal(result.status,200,JSON.stringify(result.body));
}

test('Phase 1 API acceptance on isolated arabyaty_test', { timeout: 180_000, skip:!enabled }, async t => {
  const legacy=await prepareDatabase();
  const {app}=await import('../src/app.js');
  const {pool}=await import('../src/db/pool.js');
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  const address=server.address();assert.ok(address&&typeof address!=='string');base=`http://127.0.0.1:${address.port}/api`;
  try {
    const adminLogin=await login(email('admin'),passwords.get(email('admin'))!);assert.equal(adminLogin.status,200);
    const adminToken=adminLogin.body.token as string;
    const driverLogin=await login(email('driver'),passwords.get(email('driver'))!);assert.equal(driverLogin.status,200);
    const driverToken=driverLogin.body.token as string;
    const customerLogin=await login(email('customer'),passwords.get(email('customer'))!);assert.equal(customerLogin.status,200);
    const customerToken=customerLogin.body.token as string;

    await t.test('legacy admin/driver/customer sessions remain valid and admin has no override grant',async()=>{
      assert.equal((await api('/auth/me',adminToken)).status,200);
      assert.equal((await api('/auth/me',driverToken)).status,200);
      assert.equal((await api('/auth/me',customerToken)).status,200);
      assert.equal(adminLogin.body.user.isSuperAdmin,true);
      assert.equal(adminLogin.body.user.permissions.some((p:any)=>p.code==='roles.override_restrictions'),false);
      assert.equal(driverLogin.body.user.role,'driver');assert.ok(driverLogin.body.user.driverId);
      assert.equal(customerLogin.body.user.role,'customer');assert.ok(customerLogin.body.user.customerId);
    });

    await t.test('customer portal and driver task APIs still authenticate',async()=>{
      assert.equal((await api('/customer/profile',customerToken)).status,200);
      assert.equal((await api('/customer/addresses',customerToken)).status,200);
      assert.equal((await api('/customer/orders',customerToken)).status,200);
      for(const path of ['/orders','/distribution','/vehicles','/trips','/expenses','/custody'])
        assert.equal((await api(path,driverToken)).status,200,`${path} should remain available to a driver`);
      assert.equal((await api('/branches',driverToken)).status,403);
    });

    const branchAResult=await api('/branches',adminToken,'POST',{name:`Branch A ${runId}`});assert.equal(branchAResult.status,201,JSON.stringify(branchAResult.body));
    const branchBResult=await api('/branches',adminToken,'POST',{name:`Branch B ${runId}`});assert.equal(branchBResult.status,201,JSON.stringify(branchBResult.body));
    const branchA=branchAResult.body.id as string,branchB=branchBResult.body.id as string;
    const roleA=await createRole(adminToken,`phase1_a_${runId}`,'Synthetic Branch A Manager');
    const roleB=await createRole(adminToken,`phase1_b_${runId}`,'Synthetic Branch B Manager');
    const managedCodes=['branches.view','branches.edit','branches.archive','users.view','users.create','users.edit','roles.view','roles.create','roles.edit','audit.view','customers.view','customers.create','customers.edit','orders.view','orders.create','orders.edit','orders.confirm','orders.approve','distribution.view'];
    await permissions(adminToken,roleA.id,managedCodes.map(code=>({code,scope:'assigned_branch' as const})));
    await permissions(adminToken,roleB.id,managedCodes.map(code=>({code,scope:'assigned_branch' as const})));
    const managerAPass=newPassword();
    const managerAResult=await api('/users',adminToken,'POST',{fullName:'Synthetic Manager A',email:email('manager-a'),password:managerAPass,baseRole:'employee',roleCodes:[roleA.code],branchIds:[branchA],defaultBranchId:branchA});
    assert.equal(managerAResult.status,201,JSON.stringify(managerAResult.body));
    const managerBPass=newPassword();
    const managerBResult=await api('/users',adminToken,'POST',{fullName:'Synthetic Manager B',email:email('manager-b'),password:managerBPass,baseRole:'employee',roleCodes:[roleB.code],branchIds:[branchB],defaultBranchId:branchB});
    assert.equal(managerBResult.status,201,JSON.stringify(managerBResult.body));passwords.set(email('manager-b'),managerBPass);
    // Keep credentials only in this process; no password or token is written to a fixture file.
    const loginA=await login(email('manager-a'),managerAPass);assert.equal(loginA.status,200,JSON.stringify(loginA.body));
    const loginB=await login(email('manager-b'),managerBPass);assert.equal(loginB.status,200,JSON.stringify(loginB.body));
    let tokenA=loginA.body.token as string,tokenB=loginB.body.token as string;
    const managerA=managerAResult.body.id as string,managerB=managerBResult.body.id as string;
    const customerA=await api('/customers',tokenA,'POST',{name:'Synthetic Customer A',phone:`+2010${randomBytes(4).toString('hex').slice(0,8)}`,address:'Test branch A'});assert.equal(customerA.status,201,JSON.stringify(customerA.body));
    const customerB=await api('/customers',tokenB,'POST',{name:'Synthetic Customer B',phone:`+2011${randomBytes(4).toString('hex').slice(0,8)}`,address:'Test branch B'});assert.equal(customerB.status,201,JSON.stringify(customerB.body));
    const product=await api('/products',adminToken,'POST',{name:`Synthetic Feed ${runId}`,category:'test',feedType:'test',sackWeightKg:25,unitPrice:100});assert.equal(product.status,201,JSON.stringify(product.body));
    const orderA=await api('/orders',tokenA,'POST',{customerId:customerA.body.id,deliveryAddress:'Synthetic A',items:[{productId:product.body.id,quantity:1,unit:'sack'}]});assert.equal(orderA.status,201,JSON.stringify(orderA.body));
    const orderB=await api('/orders',tokenB,'POST',{customerId:customerB.body.id,deliveryAddress:'Synthetic B',items:[{productId:product.body.id,quantity:1,unit:'sack'}]});assert.equal(orderB.status,201,JSON.stringify(orderB.body));
    for(const status of ['review','approved','preparing','ready_for_delivery']){const transitioned=await api(`/orders/${orderA.body.id}/status`,tokenA,'PATCH',{status});assert.equal(transitioned.status,200,`branch A order transition ${status}: ${JSON.stringify(transitioned.body)}`);}
    for(const status of ['review','approved','preparing','ready_for_delivery']){const transitioned=await api(`/orders/${orderB.body.id}/status`,tokenB,'PATCH',{status});assert.equal(transitioned.status,200,`branch B order transition ${status}: ${JSON.stringify(transitioned.body)}`);}
    const shipmentA=await api(`/orders/${orderA.body.id}/distribution`,adminToken,'POST',{});assert.equal(shipmentA.status,201,JSON.stringify(shipmentA.body));
    const shipmentB=await api(`/orders/${orderB.body.id}/distribution`,adminToken,'POST',{});assert.equal(shipmentB.status,201,JSON.stringify(shipmentB.body));

    await t.test('branch lists and URL ID tampering are isolated in backend SQL and mutations',async()=>{
      const listA=await api('/branches',tokenA),listB=await api('/branches',tokenB);
      assert.equal(listA.status,200);assert.deepEqual(listA.body.map((x:any)=>x.id),[branchA]);
      assert.equal(listB.status,200);assert.deepEqual(listB.body.map((x:any)=>x.id),[branchB]);
      const tamperBranchA=await api(`/branches/${branchB}`,tokenA,'PATCH',{name:'Tampered branch'});assert.equal(tamperBranchA.status,404,JSON.stringify(tamperBranchA.body));
      assert.equal((await api(`/branches/${branchA}`,tokenB,'PATCH',{name:'Tampered branch'})).status,404);
      assert.equal((await api(`/branches/${branchB}/archive`,tokenA,'POST',{active:false,reason:'scope test'})).status,404);
      assert.equal((await api(`/branches/${branchA}/archive`,tokenB,'POST',{active:false,reason:'scope test'})).status,404);
      assert.equal((await api('/users',tokenA)).body.some((u:any)=>u.id===managerB),false);
      assert.equal((await api('/users',tokenB)).body.some((u:any)=>u.id===managerA),false);
      assert.equal((await api(`/users/${managerB}`,tokenA,'PATCH',{fullName:'Tampered'})).status,404);
      assert.equal((await api(`/users/${managerA}`,tokenB,'PATCH',{fullName:'Tampered'})).status,404);
      assert.equal((await api(`/users/${managerB}/effective-permissions`,tokenA)).status,404);
      assert.ok((await api('/customers',tokenA)).body.some((x:any)=>x.id===customerA.body.id));
      assert.equal((await api('/customers',tokenA)).body.some((x:any)=>x.id===customerB.body.id),false);
      assert.ok((await api('/customers',tokenB)).body.some((x:any)=>x.id===customerB.body.id));
      assert.equal((await api('/customers',tokenB)).body.some((x:any)=>x.id===customerA.body.id),false);
      assert.equal((await api(`/customers/${customerB.body.id}/active`,tokenA,'PATCH',{active:false})).status,404);
      assert.equal((await api(`/customers/${customerA.body.id}/active`,tokenB,'PATCH',{active:false})).status,404);
      assert.ok((await api('/orders',tokenA)).body.some((x:any)=>x.id===orderA.body.id));
      assert.equal((await api('/orders',tokenA)).body.some((x:any)=>x.id===orderB.body.id),false);
      assert.ok((await api('/orders',tokenB)).body.some((x:any)=>x.id===orderB.body.id));
      assert.equal((await api('/orders',tokenB)).body.some((x:any)=>x.id===orderA.body.id),false);
      assert.equal((await api(`/orders/${orderB.body.id}/status`,tokenA,'PATCH',{status:'review'})).status,404);
      assert.equal((await api(`/orders/${orderA.body.id}/status`,tokenB,'PATCH',{status:'review'})).status,404);
      assert.ok((await api('/distribution',tokenA)).body.some((x:any)=>x.id===shipmentA.body.id));
      assert.equal((await api('/distribution',tokenA)).body.some((x:any)=>x.id===shipmentB.body.id),false);
      assert.ok((await api('/distribution',tokenB)).body.some((x:any)=>x.id===shipmentB.body.id));
      assert.equal((await api('/distribution',tokenB)).body.some((x:any)=>x.id===shipmentA.body.id),false);
      assert.equal((await api(`/distribution/${shipmentB.body.id}`,tokenA)).status,404);
      assert.equal((await api(`/distribution/${shipmentA.body.id}`,tokenB)).status,404);
    });

    const elevatedRole=await createRole(adminToken,`phase1_elevated_${runId}`,'Synthetic Company Scope Role');
    await permissions(adminToken,elevatedRole.id,[{code:'customers.view',scope:'all_company'}]);
    await t.test('users cannot assign themselves a permission at a broader data scope',async()=>{
      const attempt=await api(`/users/${managerA}/roles`,tokenA,'PUT',{roleCodes:[elevatedRole.code]});
      assert.equal(attempt.status,403,'self-assignment of an all-company role must be rejected');
      const ownRole=await api(`/roles/${roleA.id}/permissions`,tokenA,'PUT',{permissions:managedCodes.map(code=>({code,scope:code==='customers.view'?'all_company':'assigned_branch'}))});
      assert.equal(ownRole.status,403,'a user must not widen the scope on a role assigned to itself');
      const restored=await api(`/users/${managerA}/roles`,adminToken,'PUT',{roleCodes:[roleA.code]});assert.equal(restored.status,200);
      tokenA=(await login(email('manager-a'),managerAPass)).body.token;
    });

    await t.test('disabling a user and resetting a password revoke previously issued tokens',async()=>{
      const lowRole=await createRole(adminToken,`phase1_low_${runId}`,'Synthetic Low Permission Role');
      const lowPass=newPassword();
      const low=await api('/users',tokenA,'POST',{fullName:'Synthetic Revoked User',email:email('revoked'),password:lowPass,baseRole:'employee',roleCodes:[lowRole.code],branchIds:[branchA],defaultBranchId:branchA});
      assert.equal(low.status,201,JSON.stringify(low.body));
      const lowLogin=await login(email('revoked'),lowPass);assert.equal(lowLogin.status,200);
      const deactivate=await api(`/users/${low.body.id}`,tokenA,'PATCH',{active:false,reason:'integration acceptance'});assert.equal(deactivate.status,200);
      assert.equal((await api('/auth/me',lowLogin.body.token)).status,401);
      const oldB=(await api('/auth/me',tokenB)).status;assert.equal(oldB,200);
      const resetPass=newPassword();
      const reset=await api(`/users/${managerB}/reset-password`,adminToken,'POST',{password:resetPass,reason:'integration acceptance'});assert.equal(reset.status,200);
      assert.equal((await api('/auth/me',tokenB)).status,401);
      const newB=await login(email('manager-b'),resetPass);assert.equal(newB.status,200);tokenB=newB.body.token;
    });

    await t.test('FoundationAdmin browser flows and permission-aware controls', { timeout:90_000 }, async t => {
      const chromePath=['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find(p=>existsSync(p));
      if(!chromePath){t.skip('Chrome is not installed');return;}
      const profile=await mkdtemp(path.join(os.tmpdir(),'arabyaty-phase1-chrome-'));
      const previousApi=process.env.VITE_API_URL;
      process.env.VITE_API_URL=base;
      const web=await createViteServer({configFile:path.join(repoRoot,'apps','web','vite.config.ts'),root:path.join(repoRoot,'apps','web'),envDir:repoRoot,logLevel:'error',server:{host:'127.0.0.1',port:5173,strictPort:true}});
      let chrome:any, socket:any, commandId=0, promptValues:string[]=[];
      let cdp:(method:string,params?:any)=>Promise<any>;
      const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void}>();
      try {
        await web.listen();
        chrome=spawn(chromePath,['--headless=new','--no-sandbox','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-allow-origins=*','--remote-debugging-port=55433',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore',windowsHide:true});
        let version:any;
        for(let i=0;i<80;i++){try{version=await (await fetch('http://127.0.0.1:55433/json/version')).json();break;}catch{await new Promise(r=>setTimeout(r,250));}}
        assert.ok(version?.Browser,'Chrome DevTools did not start');
        const target=await (await fetch('http://127.0.0.1:55433/json/new?'+encodeURIComponent('http://localhost:5173/'),{method:'PUT'})).json() as any;
        socket=new WebSocket(target.webSocketDebuggerUrl);
        await new Promise<void>((resolve,reject)=>{socket.addEventListener('open',()=>resolve(),{once:true});socket.addEventListener('error',()=>reject(new Error('Chrome DevTools websocket failed')),{once:true});});
        socket.addEventListener('message',(event:any)=>{const message=JSON.parse(String(event.data));if(message.method==='Page.javascriptDialogOpening'){void cdp('Page.handleJavaScriptDialog',{accept:true,promptText:promptValues.shift()??''});return;}const call=pending.get(message.id);if(call){pending.delete(message.id);message.error?call.reject(new Error(message.error.message)):call.resolve(message.result);}});
        cdp=(method:string,params:any={})=>new Promise<any>((resolve,reject)=>{const id=++commandId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));});
        const evaluate=async(expression:string)=>{const out=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(out.exceptionDetails)throw new Error(JSON.stringify(out.exceptionDetails));return out.result?.value;};
        await cdp('Page.enable');await cdp('Runtime.enable');
        await cdp('Page.navigate',{url:'http://localhost:5173/'});
        await new Promise(r=>setTimeout(r,500));
        await evaluate(`localStorage.setItem('arabyaty_token',${JSON.stringify(adminToken)})`);
        await cdp('Page.reload',{ignoreCache:true});
        const clickSelector=async(selector:string)=>{await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);await cdp('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});await cdp('Input.dispatchKeyEvent',{type:'char',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});};
        const waitFor=async(expr:string)=>{for(let i=0;i<100;i++){const value=await evaluate(expr);if(value)return value;await new Promise(r=>setTimeout(r,150));}throw new Error('UI did not reach expected state: '+expr);};
        await waitFor("Boolean(document.querySelector('nav button'))");
        await evaluate("document.querySelector('nav button:last-child')?.click()");
        await waitFor("Boolean(document.querySelector('.foundation-admin'))");
        await waitFor("Boolean(document.querySelector('.foundation-toolbar button'))");
        const toolbarClick="document.querySelector('.foundation-toolbar button')?.click()";
        promptValues=['x','Test City'];await clickSelector('.foundation-toolbar button');
        await new Promise(r=>setTimeout(r,700));
        const invalidState=await evaluate("JSON.stringify({alert:document.querySelector('.foundation-alert.error')?.textContent,notice:document.querySelector('.foundation-alert:not(.error)')?.textContent,tab:document.querySelector('.foundation-tabs button.active')?.textContent,button:document.querySelector('.foundation-toolbar button')?.textContent,disabled:document.querySelector('.foundation-toolbar button')?.disabled})");
        assert.ok(await evaluate("Boolean(document.querySelector('.foundation-alert.error')?.textContent)"),`invalid branch should show an error; remaining prompts=${promptValues.length}; ${invalidState}`);
        promptValues=[`UI Acceptance ${runId}`,'Test City'];await clickSelector('.foundation-toolbar button');
        const branchCode=await waitFor(`(()=>[...document.querySelectorAll('.foundation-cards article')].find(x=>x.textContent.includes('UI Acceptance ${runId}'))?.querySelector('small')?.textContent)()`);
        assert.ok(branchCode);
        assert.ok(await evaluate("Boolean(document.querySelector('.foundation-alert:not(.error)'))"),'successful branch creation should show a success message');
        await evaluate("document.querySelectorAll('.foundation-tabs button')[1].click()");
        await waitFor("Boolean(document.querySelector('.foundation-table-wrap tbody'))");
        const uiUserEmail=email('ui-user');const uiPass=newPassword();
        promptValues=['UI Acceptance User',uiUserEmail,uiPass,'employee',String(branchCode)];await clickSelector('.foundation-toolbar button');
        await waitFor(`[...document.querySelectorAll('.foundation-table-wrap tbody tr')].some(x=>x.textContent.includes(${JSON.stringify(uiUserEmail)}))`);
        const assignedBranch=await api('/users',adminToken);
        const uiUser=assignedBranch.body.find((x:any)=>x.email===uiUserEmail);assert.ok(uiUser);assert.equal(uiUser.branches.length,1);assert.equal(uiUser.branches[0].code,branchCode);
        await evaluate("document.querySelectorAll('.foundation-tabs button')[2].click()");
        await waitFor("Boolean(document.querySelector('.foundation-table-wrap tbody'))");
        const roleCode=`ui_accept_${runId}`;const roleName=`UI Acceptance ${runId}`;
        promptValues=[roleName,roleCode];await clickSelector('.foundation-toolbar button');
        await waitFor(`[...document.querySelectorAll('.foundation-table-wrap tbody tr')].some(x=>x.textContent.includes(${JSON.stringify(roleCode)}))`);
        await evaluate("document.querySelectorAll('.foundation-tabs button')[3].click()");
        await waitFor("Boolean(document.querySelector('.foundation-role-select select'))");
        const role=await api('/roles',adminToken);const uiRole=role.body.find((x:any)=>x.code===roleCode);assert.ok(uiRole);
        await evaluate(`(()=>{const x=document.querySelector('.foundation-role-select select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(x,${JSON.stringify(uiRole.id)});x.dispatchEvent(new Event('input',{bubbles:true}));x.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        await new Promise(r=>setTimeout(r,250));
        await evaluate("(()=>{const row=[...document.querySelectorAll('.foundation-table-wrap tbody tr')].filter(x=>x.firstElementChild?.textContent==='branches').at(-1);if(!row)throw Error('branches permission row missing');row.querySelector('input[type=checkbox]').click()})()");
        await waitFor(`(()=>{const r=[...document.querySelectorAll('.foundation-table-wrap tbody tr')].filter(x=>x.firstElementChild?.textContent==='branches').at(-1);return r?.querySelector('input[type=checkbox]')?.checked})()`);
        let dbGrant:any=null;for(let i=0;i<40;i++){dbGrant=await adminDb.query('SELECT 1 FROM role_permissions WHERE role_id=$1 AND permission_id=(SELECT id FROM permissions WHERE code=$2)',[uiRole.id,'branches.view']);if(dbGrant.rowCount)break;await new Promise(r=>setTimeout(r,150));}
        const matrixState=await evaluate("JSON.stringify({selected:document.querySelector('.foundation-role-select select')?.value,checked:[...document.querySelectorAll('.foundation-table-wrap input[type=checkbox]')].find(x=>x.closest('tr')?.firstElementChild?.textContent==='branches')?.checked,error:document.querySelector('.foundation-alert.error')?.textContent,notice:document.querySelector('.foundation-alert:not(.error)')?.textContent})");
        const updatedRole=(await api('/roles',adminToken)).body.find((x:any)=>x.code===roleCode);assert.ok(updatedRole.permissions.some((x:any)=>x.code==='branches.view'),`matrix permission was not saved; db=${dbGrant.rowCount}; state=${matrixState}`);
        await evaluate("document.querySelectorAll('.foundation-tabs button')[4].click()");
        await waitFor("Boolean(document.querySelector('.foundation-table-wrap tbody tr'))");
        const managerIdentity=await api('/auth/me',tokenA);assert.equal(managerIdentity.status,200,'manager session should still be valid');assert.ok(managerIdentity.body.permissions.some((x:any)=>x.code==='branches.view'),'test manager needs foundation view permission');
        await evaluate(`localStorage.setItem('arabyaty_token',${JSON.stringify(tokenA)})`);await cdp('Page.reload',{ignoreCache:true});
        await waitFor("Boolean(document.querySelector('nav button')||document.querySelector('.login-page'))");
        const managerBoot=await evaluate("JSON.stringify({nav:document.querySelectorAll('nav button').length,login:Boolean(document.querySelector('.login-page')),error:document.querySelector('.login-page .form-error')?.textContent})");
        assert.ok(await evaluate("Boolean(document.querySelector('nav button'))"),`manager navigation missing: ${managerBoot}`);
        await evaluate("document.querySelector('nav button:last-child')?.click()");
        const managerFoundation=await evaluate("Boolean(document.querySelector('.foundation-admin'))");assert.ok(managerFoundation,`manager foundation view did not render: ${managerBoot}`);
        const managerCanCreateBranch=await evaluate("Boolean(document.querySelector('.foundation-toolbar button'))");assert.equal(managerCanCreateBranch,false,'manager without branches.create must not see branch creation');
      } finally {
        try{socket?.close();}catch{};try{if(chrome){chrome.kill();if(chrome.exitCode===null)await new Promise<void>(resolve=>chrome.once('exit',()=>resolve()));}}catch{};await web.close();
        if(previousApi===undefined)delete process.env.VITE_API_URL;else process.env.VITE_API_URL=previousApi;
        const resolved=path.resolve(profile);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));await rm(resolved,{recursive:true,force:true,maxRetries:10,retryDelay:300});
      }
    });

    await t.test('audit records role and user create, edit, deactivate, and permission changes',async()=>{
      assert.equal((await api(`/roles/${elevatedRole.id}`,adminToken,'PATCH',{name:'Synthetic Company Scope Role Edited'})).status,200);
      assert.equal((await api(`/roles/${elevatedRole.id}`,adminToken,'PATCH',{active:false})).status,200);
      const edit=await api(`/users/${managerA}`,adminToken,'PATCH',{fullName:'Synthetic Manager A Edited'});assert.equal(edit.status,200);
      const logs=await api('/audit?limit=200',adminToken);assert.equal(logs.status,200);
      const changes=logs.body.map((x:any)=>`${x.module}:${x.action}`);
      for(const expected of ['branches:create','roles:create','roles:set_permissions','roles:edit','roles:deactivate','users:create','users:edit','users:deactivate'])
        assert.ok(changes.includes(expected),`missing audit event ${expected}`);
      const editEntry=logs.body.find((x:any)=>x.module==='users'&&x.action==='edit'&&x.record_id===managerA);assert.ok(editEntry?.actor_user_id&&editEntry.old_values&&editEntry.new_values&&editEntry.created_at);
      const roleEdit=logs.body.find((x:any)=>x.module==='roles'&&x.action==='edit'&&x.record_id===elevatedRole.id);assert.ok(roleEdit?.actor_user_id&&roleEdit.old_values&&roleEdit.new_values&&roleEdit.created_at);
    });

    await t.test('last active super administrator cannot be deactivated',async()=>{
      const onlyAdmin=await api('/users',adminToken);
      const superUser=onlyAdmin.body.find((u:any)=>u.id===legacy.admin);assert.ok(superUser);
      for(const user of onlyAdmin.body.filter((u:any)=>u.id!==legacy.admin&&u.active&&u.roles?.includes('super_admin'))){const cleanup=await api(`/users/${user.id}`,adminToken,'PATCH',{active:false,reason:'isolated acceptance fixture cleanup'});assert.equal(cleanup.status,200);}
      const roles=await api('/roles',adminToken);const superRole=roles.body.find((r:any)=>r.code==='super_admin');assert.ok(superRole);
      assert.equal((await api(`/roles/${superRole.id}`,adminToken,'PATCH',{active:false})).status,409);
      const result=await api(`/users/${legacy.admin}`,adminToken,'PATCH',{active:false,reason:'must be rejected'});
      assert.equal(result.status,409);
      assert.equal((await api('/auth/me',adminToken)).status,200);
    });
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await (await import('../src/db/pool.js')).pool.end();
    await adminDb.end();
  }
});
