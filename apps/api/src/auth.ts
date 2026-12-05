import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { pool } from './db/pool.js';

export type Role = 'admin' | 'driver' | 'customer' | 'employee';
export type DataScope = 'all_company' | 'assigned_branch' | 'own_records' | 'assigned_records';
export type PermissionGrant = { code: string; scope: DataScope; sensitive: boolean };
export interface AuthRequest extends Request {
  auth?: {
    userId: string; role: Role; driverId: string | null; customerId: string | null;
    roles: string[]; permissions: PermissionGrant[]; branchIds: string[]; defaultBranchId: string | null;
    tokenVersion: number; isSuperAdmin: boolean;
  };
}

const secret = () => { const value = process.env.JWT_SECRET; if (!value || value.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters'); return value; };
export function signToken(payload: { userId: string; role: Role; driverId: string | null; customerId?: string | null; tokenVersion?: number }) {
  return jwt.sign({ ...payload, customerId: payload.customerId ?? null, tokenVersion: payload.tokenVersion ?? 0 }, secret(), { expiresIn: (process.env.JWT_EXPIRES_IN ?? '12h') as jwt.SignOptions['expiresIn'] });
}

const identityQuery = `SELECT u.id,u.role,u.token_version,d.id driver_id,c.id customer_id,
  COALESCE((SELECT json_agg(r.code ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.active=true),'[]') roles,
  COALESCE((SELECT json_agg(json_build_object('code',x.code,'scope',x.scope,'sensitive',x.sensitive)) FROM (
    SELECT p.code,p.sensitive,CASE COALESCE(ur.scope_override,rp.data_scope,r.data_scope)
      WHEN 'all_company' THEN 'all_company' WHEN 'assigned_branch' THEN 'assigned_branch'
      WHEN 'own_records' THEN 'own_records' ELSE 'assigned_records' END scope
    FROM user_roles ur JOIN roles r ON r.id=ur.role_id AND r.active=true
    JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id
    WHERE ur.user_id=u.id GROUP BY p.code,p.sensitive,COALESCE(ur.scope_override,rp.data_scope,r.data_scope)
  ) x),'[]') permissions,
  COALESCE((SELECT json_agg(json_build_object('id',b.id,'isDefault',ba.is_default) ORDER BY ba.is_default DESC,b.name)
    FROM user_branch_access ba JOIN branches b ON b.id=ba.branch_id AND b.active=true WHERE ba.user_id=u.id),'[]') branches
  FROM users u LEFT JOIN drivers d ON d.user_id=u.id LEFT JOIN customers c ON c.user_id=u.id WHERE u.id=$1 AND u.active=true`;

export async function loadIdentity(userId: string) {
  const q = await pool.query(identityQuery, [userId]);
  if (!q.rowCount) return null;
  const row = q.rows[0];
  const roles = (row.roles as string[]).filter(Boolean);
  const permissions = (row.permissions as PermissionGrant[]).filter(p => p?.code);
  const branches = (row.branches as Array<{id:string;isDefault:boolean}>) || [];
  return {
    userId: row.id as string, role: row.role as Role,
    driverId: (row.driver_id as string | null) ?? null, customerId: (row.customer_id as string | null) ?? null,
    roles, permissions, branchIds: branches.map(b=>b.id), defaultBranchId: branches.find(b=>b.isDefault)?.id ?? null,
    tokenVersion: Number(row.token_version || 0), isSuperAdmin: roles.includes('super_admin')
  };
}

export async function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'يلزم تسجيل الدخول' });
  try {
    const claims = jwt.verify(token, secret()) as jwt.JwtPayload & { userId?: string; tokenVersion?: number };
    if (!claims.userId) return res.status(401).json({ error: 'الجلسة غير صالحة' });
    const identity = await loadIdentity(claims.userId);
    if (!identity || Number(claims.tokenVersion ?? 0) !== identity.tokenVersion) return res.status(401).json({ error: 'الحساب غير متاح أو انتهت الجلسة' });
    req.auth = identity;
    return next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) return res.status(401).json({ error: 'انتهت الجلسة أو أن الرمز غير صالح' });
    return next(error);
  }
}

function moduleForPath(rawPath: string) {
  const path = rawPath.replace(/^\/api/, '');
  if (path.startsWith('/branches')) return 'branches';
  if (path.startsWith('/users') || path.startsWith('/auth/users')) return 'users';
  if (path.startsWith('/roles')) return 'roles';
  if (path.startsWith('/audit')) return 'audit';
  if (path.startsWith('/distribution')) return 'distribution';
  if (path.startsWith('/customer/orders')) return 'orders';
  if (path.startsWith('/customer/quote')) return 'orders';
  if (path.startsWith('/customer/')) return 'customers';
  if (path.startsWith('/customers')) return path.includes('price-list') ? 'pricing' : 'customers';
  if (path.startsWith('/price-') || path.startsWith('/pricing/')) return 'pricing';
  if (path.startsWith('/catalog')) return path.endsWith('/quote') ? 'orders' : 'products';
  if (path.startsWith('/products')) return 'products';
  if (path.startsWith('/orders')) return path.includes('/distribution') ? 'distribution' : 'orders';
  if (path.startsWith('/vehicles')) return 'vehicles';
  if (path.startsWith('/drivers')) return 'drivers';
  if (path.startsWith('/trips')) return 'trips';
  if (path.startsWith('/expenses')) return 'expenses';
  if (path.startsWith('/custody')) return 'custody';
  if (path.startsWith('/dashboard')) return 'dashboard';
  return null;
}

function actionForRequest(req: AuthRequest, rawPath: string): string {
  const path=rawPath.replace(/^\/api/,'');
  if (req.method==='GET') return 'view';
  if (path.endsWith('/files/:kind')) return 'confirm';
  if (path.endsWith('/assign') || path.endsWith('/dispatch')) return 'assign';
  if (path.endsWith('/review')) return 'approve';
  if (path.endsWith('/fail')) return 'reject';
  if (path.endsWith('/reject')) return 'reject';
  if (path.endsWith('/cancel')) return 'cancel';
  if (path.endsWith('/archive')) return 'archive';
  if (path.endsWith('/approve')) return 'approve';
  if (path.endsWith('/confirm') || path.endsWith('/accept-price') || path.endsWith('/confirm-load') || path.endsWith('/delivery') || path.endsWith('/arrive') || path.endsWith('/depart') || path.endsWith('/finish-trip') || path.endsWith('/delivered')) return 'confirm';
  if (path.endsWith('/status')) {
    const status=String(req.body?.status||'');
    if(status==='cancelled')return 'cancel';
    if(status==='approved')return 'approve';
    if(status==='review')return 'confirm';
    return 'edit';
  }
  if (req.method==='POST') return 'create';
  if (req.method==='DELETE') return 'delete';
  if (req.method==='PUT'||req.method==='PATCH') return 'edit';
  return 'view';
}

export function permissionCodeForRequest(req: AuthRequest) {
  const rawPath=`${req.baseUrl||''}${typeof req.route?.path==='string'?req.route.path:req.path}`;
  const module=moduleForPath(rawPath);
  if(!module)return null;
  if(module==='orders'&&rawPath.includes('/orders/:orderId/distribution'))return 'distribution.create';
  if(module==='orders'&&rawPath.endsWith('/orders/:id/dispatch'))return 'distribution.assign';
  if(module==='pricing'&&['POST','PUT','PATCH','DELETE'].includes(req.method))return req.method==='POST'?'pricing.create':'pricing.change_prices';
  return `${module}.${actionForRequest(req,rawPath)}`;
}

export function hasPermission(auth: AuthRequest['auth'], code: string, scopes?: DataScope[]) {
  if (!auth) return false;
  if (auth.isSuperAdmin) return true;
  return auth.permissions.some(p=>p.code===code&&(!scopes||scopes.includes(p.scope)));
}

export function requirePermission(code: string, scopes?: DataScope[]) {
  return (req: AuthRequest,res: Response,next: NextFunction) => {
    if(hasPermission(req.auth,code,scopes))return next();
    return res.status(403).json({error:'ليست لديك صلاحية لهذا الإجراء'});
  };
}

export function allow(..._legacyRoles: Role[]) {
  return (req: AuthRequest,res: Response,next: NextFunction) => {
    if(req.auth?.isSuperAdmin)return next();
    const code=permissionCodeForRequest(req);
    const grants=req.auth?.permissions.filter(p=>p.code===code)||[];
    if(!grants.length)return res.status(403).json({error:'ليست لديك صلاحية لهذا الإجراء'});
    const scoped=grants.find(p=>p.scope==='all_company');if(scoped)return next();
    const branchGrant=grants.find(p=>p.scope==='assigned_branch');
    if(!branchGrant)return next();
    const path=`${req.baseUrl||''}${typeof req.route?.path==='string'?req.route.path:req.path}`.replace(/^\/api/,'');
    const branchIds=req.auth!.branchIds;
    const check=async()=>{
      if(req.body?.branchId&&!branchIds.includes(String(req.body.branchId)))return false;
      const id=String(req.params.id||'');
      if(path==='/dashboard')return false;
      if(path.startsWith('/orders/:orderId/distribution')){const q=await pool.query('SELECT branch_id FROM orders WHERE id=$1',[req.params.orderId]);return Boolean(q.rows[0]&&q.rows[0].branch_id&&branchIds.includes(q.rows[0].branch_id));}
      if(path.startsWith('/distribution/:id')){const q=await pool.query('SELECT o.branch_id FROM distribution_shipments s JOIN orders o ON o.id=s.order_id WHERE s.id=$1',[id]);return Boolean(q.rows[0]&&q.rows[0].branch_id&&branchIds.includes(q.rows[0].branch_id));}
      if(path.startsWith('/customers/:id/price-lists')||path.startsWith('/customers/:id/addresses')){const q=await pool.query('SELECT branch_id FROM customers WHERE id=$1',[req.params.id]);return Boolean(q.rows[0]&&q.rows[0].branch_id&&branchIds.includes(q.rows[0].branch_id));}
      const tableByModule:Record<string,string>={branches:'branches',customers:'customers',orders:'orders',vehicles:'vehicles',drivers:'drivers',trips:'trips',expenses:'expenses'};
      const table=tableByModule[moduleForPath(path)||''];
      if(table&&id){const q=await pool.query(`SELECT branch_id FROM ${table} WHERE id=$1`,[id]);return Boolean(q.rows[0]&&q.rows[0].branch_id&&branchIds.includes(q.rows[0].branch_id));}
      if(path.startsWith('/users/:id')){const q=await pool.query('SELECT 1 FROM user_branch_access WHERE user_id=$1 AND branch_id=ANY($2::uuid[]) LIMIT 1',[id,branchIds]);return Boolean(q.rowCount);}
      if(req.method==='POST'&&!req.body?.branchId)return Boolean(req.auth!.defaultBranchId&&branchIds.includes(req.auth!.defaultBranchId));
      if(req.method==='POST'||req.method==='PUT'||req.method==='PATCH')return Boolean(req.body?.branchId&&branchIds.includes(String(req.body.branchId)));
      return true;
    };
    check().then(ok=>ok?next():res.status(404).json({error:'السجل غير موجود أو خارج نطاق الفروع المصرح بها'})).catch(next);
  };
}

export function branchIsAssigned(auth: AuthRequest['auth'],branchId: string | null,module='branches') {
  if(!auth)return false;
  if(auth.isSuperAdmin||auth.permissions.some(p=>p.scope==='all_company'&&p.code.startsWith(`${module}.`)))return true;
  return Boolean(branchId&&auth.branchIds.includes(branchId));
}

export function branchFilter(auth: NonNullable<AuthRequest['auth']>,column: string,firstParam=1,module='branches') {
  if(auth.isSuperAdmin||auth.permissions.some(p=>p.scope==='all_company'&&p.code.startsWith(`${module}.`)))return {sql:'',values:[] as unknown[]};
  return {sql:`${column}=ANY($${firstParam}::uuid[])`,values:[auth.branchIds]};
}

export function activeCustomer(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.auth || req.auth.role !== 'customer' || !req.auth.customerId) return res.status(403).json({ error: 'هذه الخدمة متاحة لحسابات العملاء فقط' });
  pool.query(`SELECT 1 FROM customers c JOIN users u ON u.id=c.user_id WHERE c.id=$1 AND c.user_id=$2 AND c.active=true AND u.active=true`,[req.auth.customerId,req.auth.userId])
    .then(q=>q.rowCount?next():res.status(403).json({error:'حساب العميل موقوف'})).catch(next);
}

export function activeDriver(req: AuthRequest, res: Response, next: NextFunction) {
  if(!req.auth?.driverId)return res.status(403).json({error:'هذه الخدمة متاحة لحسابات السائقين فقط'});
  pool.query(`SELECT 1 FROM drivers d JOIN users u ON u.id=d.user_id WHERE d.id=$1 AND u.id=$2 AND u.active=true`,[req.auth.driverId,req.auth.userId])
    .then(q=>q.rowCount?next():res.status(403).json({error:'حساب السائق غير نشط'})).catch(next);
}
