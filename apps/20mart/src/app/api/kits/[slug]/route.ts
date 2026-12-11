import { customerRoute } from '@20mart/server/next';
import { getPublicKit } from '@20mart/server/kits';
import { notFound } from '@20mart/server/errors';
export const dynamic='force-dynamic';
export const GET=customerRoute({auth:'optional'},async ({params})=>{const kit=await getPublicKit(params.slug??'');if(!kit)throw notFound('Kit');return {kit};});
