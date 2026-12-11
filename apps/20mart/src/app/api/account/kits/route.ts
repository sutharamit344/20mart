import { customerRoute } from '@20mart/server/next';
import { listCustomerKits,saveCustomerKit } from '@20mart/server/kits';
export const dynamic='force-dynamic';
export const GET=customerRoute({auth:'required'},async ({customer})=>({items:await listCustomerKits(customer!.id)}));
export const POST=customerRoute({auth:'required',rateLimit:{key:'customer-kit-create',limit:20,windowMs:60000}},async ({req,customer})=>({kit:await saveCustomerKit(customer!.id,await req.json().catch(()=>({})))}));
