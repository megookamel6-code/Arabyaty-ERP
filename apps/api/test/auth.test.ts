import '../src/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { branchFilter, hasPermission, permissionCodeForRequest, type AuthRequest } from '../src/auth.js';

const identity = {
  userId:'user-1', role:'employee' as const, driverId:null, customerId:null,
  roles:['branch_manager'], permissions:[{code:'orders.view',scope:'assigned_branch' as const,sensitive:false}],
  branchIds:['branch-a'], defaultBranchId:'branch-a', tokenVersion:0, isSuperAdmin:false
};

test('permission checks require both the requested action and an allowed data scope',()=>{
  assert.equal(hasPermission(identity,'orders.view',['assigned_branch']),true);
  assert.equal(hasPermission(identity,'orders.view',['all_company']),false);
  assert.equal(hasPermission(identity,'orders.delete'),false);
});

test('branch filters bind assigned branches into SQL rather than trusting URL parameters',()=>{
  assert.deepEqual(branchFilter(identity,'o.branch_id'),{sql:'o.branch_id=ANY($1::uuid[])',values:[['branch-a']]});
  assert.deepEqual(branchFilter({...identity,isSuperAdmin:true},'o.branch_id'),{sql:'',values:[]});
});

test('request permission mapping resolves module and action from the API route',()=>{
  const req={method:'GET',baseUrl:'/api',route:{path:'/orders'},path:'/orders'} as unknown as AuthRequest;
  assert.equal(permissionCodeForRequest(req),'orders.view');
  const dispatch={method:'PUT',baseUrl:'/api',route:{path:'/orders/:id/dispatch'},path:'/orders/:id/dispatch'} as unknown as AuthRequest;
  assert.equal(permissionCodeForRequest(dispatch),'distribution.assign');
});
