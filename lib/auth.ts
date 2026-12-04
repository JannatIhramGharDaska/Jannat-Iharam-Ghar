import jwt from 'jsonwebtoken';
import { cookies } from 'next/headers';
import { prisma } from './prisma';
export const ADMIN_COOKIE = 'jannat_admin_token';
function secret(){const s=process.env.JWT_SECRET;if(!s||s.length<32)throw new Error('JWT_SECRET must be at least 32 characters');return s;}
export function createAdminToken(username: string, adminId: string) {
  return jwt.sign({ username, role: 'admin' }, secret(), { subject: adminId, expiresIn: '7d' });
}
export function verifyAdminToken(token:string){try{return (jwt.verify(token,secret()) as {role?:string}).role==='admin';}catch{return false;}}
export async function isAdmin() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE)?.value;
  return !!token && verifyAdminToken(token);
}

export async function currentAdmin() {
  const token = (await cookies()).get(ADMIN_COOKIE)?.value;
  if (!token) return null;
  let claims: string | jwt.JwtPayload;
  try {
    claims = jwt.verify(token, secret(), { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  if (typeof claims === 'string' || claims.role !== 'admin' || !claims.sub) return null;
  return prisma.admin.findUnique({ where: { id: claims.sub }, select: { id: true } });
}
