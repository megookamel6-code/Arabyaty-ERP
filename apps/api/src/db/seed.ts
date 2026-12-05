import '../env.js';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';
const client = await pool.connect();
try {
  await client.query('BEGIN');
  const adminHash = await bcrypt.hash('Admin123!', 12), driverHash = await bcrypt.hash('Driver123!', 12);
  const admin = await client.query(`INSERT INTO users(full_name,email,password_hash,role) VALUES('مدير النظام','admin@arabyaty.local',$1,'admin') ON CONFLICT(email) DO UPDATE SET full_name=EXCLUDED.full_name RETURNING id`, [adminHash]);
  const driverUser = await client.query(`INSERT INTO users(full_name,email,password_hash,role) VALUES('أحمد محمد','driver@arabyaty.local',$1,'driver') ON CONFLICT(email) DO UPDATE SET full_name=EXCLUDED.full_name RETURNING id`, [driverHash]);
  const driver = await client.query(`INSERT INTO drivers(user_id,phone,license_number,custody_balance) VALUES($1,'01000000000','DL-1001',3000) ON CONFLICT(user_id) DO UPDATE SET phone=EXCLUDED.phone RETURNING id`, [driverUser.rows[0].id]);
  const vehicle = await client.query(`INSERT INTO vehicles(plate_number,brand,model,current_odometer,oil_interval_km,last_oil_odometer) VALUES('أ ب ج 1234','Toyota','Corolla',48250,5000,45000) ON CONFLICT(plate_number) DO UPDATE SET plate_number=EXCLUDED.plate_number RETURNING id`, []);
  await client.query(`INSERT INTO vehicle_assignments(vehicle_id,driver_id) SELECT $1,$2 WHERE NOT EXISTS(SELECT 1 FROM vehicle_assignments WHERE vehicle_id=$1 AND ended_at IS NULL)`, [vehicle.rows[0].id, driver.rows[0].id]);
  await client.query(`INSERT INTO custody_transactions(driver_id,type,amount,description) SELECT $1,'allocation',3000,'رصيد العهدة الافتتاحي' WHERE NOT EXISTS(SELECT 1 FROM custody_transactions WHERE driver_id=$1 AND type='allocation')`, [driver.rows[0].id]);
  await client.query('COMMIT'); console.log('Seed data ready: admin@arabyaty.local / Admin123!, driver@arabyaty.local / Driver123!');
} catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); await pool.end(); }
