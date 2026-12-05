import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const maxFileBytes=8*1024*1024;
const allowed=new Set(['image/jpeg','image/png','image/webp','application/pdf']);
function storageRoot(){return path.resolve(process.env.PRIVATE_UPLOAD_DIR||path.join(process.cwd(),'private-uploads'));}
function isS3(){return process.env.PRIVATE_STORAGE_DRIVER==='s3';}
function s3(){const bucket=process.env.PRIVATE_S3_BUCKET,region=process.env.PRIVATE_S3_REGION;if(!bucket||!region)throw new Error('PRIVATE_S3_BUCKET and PRIVATE_S3_REGION are required for S3 storage');return{client:new S3Client({region, ...(process.env.PRIVATE_S3_ENDPOINT?{endpoint:process.env.PRIVATE_S3_ENDPOINT,forcePathStyle:true}:{})}),bucket};}
function extensionFor(mime:string){return ({'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp','application/pdf':'.pdf'} as Record<string,string>)[mime];}
function matchesMagic(bytes:Buffer,mime:string){
  if(mime==='image/jpeg')return bytes.length>=16&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff&&bytes.at(-2)===0xff&&bytes.at(-1)===0xd9;
  if(mime==='image/png')return bytes.length>=45&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.readUInt32BE(8)===13&&bytes.toString('ascii',12,16)==='IHDR'&&bytes.toString('ascii',bytes.length-8,bytes.length-4)==='IEND';
  if(mime==='image/webp')return bytes.length>=30&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'&&bytes.readUInt32LE(4)+8<=bytes.length;
  if(mime==='application/pdf')return bytes.length>=16&&bytes.subarray(0,5).toString('ascii')==='%PDF-'&&bytes.toString('latin1',Math.max(0,bytes.length-1024)).includes('%%EOF');
  return false;
}
export async function savePrivateFile(bytes:Buffer,mime:string){
  if(!allowed.has(mime)||bytes.length<1||bytes.length>maxFileBytes||!matchesMagic(bytes,mime))throw Object.assign(new Error('نوع الملف غير مدعوم أو حجمه يتجاوز 8 ميجابايت'),{status:400});
  const key=`${randomUUID()}${extensionFor(mime)}`;
  if(isS3()){const {client,bucket}=s3();await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:mime,ServerSideEncryption:'AES256',Metadata:{private:'true'}}));}
  else{const root=storageRoot();await mkdir(root,{recursive:true});await writeFile(path.join(root,key),bytes,{flag:'wx',mode:0o600});}
  return {key,byteSize:bytes.length};
}
export async function readPrivateFile(key:string){
  if(!/^[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/.test(key))throw Object.assign(new Error('الملف غير موجود'),{status:404});
  try{if(isS3()){const {client,bucket}=s3();const response=await client.send(new GetObjectCommand({Bucket:bucket,Key:key}));if(!response.Body)throw new Error('empty object');return Buffer.from(await response.Body.transformToByteArray());}return await readFile(path.join(storageRoot(),key));}catch{throw Object.assign(new Error('الملف غير موجود'),{status:404});}
}
export async function removePrivateFile(key:string){try{if(isS3()){const {client,bucket}=s3();await client.send(new DeleteObjectCommand({Bucket:bucket,Key:key}));}else await unlink(path.join(storageRoot(),key));}catch{/* already removed */}}
