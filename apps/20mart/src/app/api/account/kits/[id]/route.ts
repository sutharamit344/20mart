import { customerRoute } from '@20mart/server/next';
import { getCustomerKit,saveCustomerKit,deleteCustomerKit } from '@20mart/server/kits';
export const dynamic='force-dynamic';
export const GET=customerRoute({auth:'required'},async ({customer,params})=>({kit:await getCustomerKit(customer!.id,params.id!)}));
export const PATCH=customerRoute({auth:'required'},async ({req,customer,params})=>({kit:await saveCustomerKit(customer!.id,await req.json().catch(()=>({})),params.id!)}));
export const DELETE=customerRoute({auth:'required'},async ({customer,params})=>{await deleteCustomerKit(customer!.id,params.id!);return {ok:true};});
