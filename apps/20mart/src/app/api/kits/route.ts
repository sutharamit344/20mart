import { customerRoute } from '@20mart/server/next';
import { listPublicKits } from '@20mart/server/kits';
export const dynamic='force-dynamic';
export const GET=customerRoute({auth:'optional'},async ({req})=>({items:await listPublicKits(req.nextUrl.searchParams.get('featured')==='1')}));
