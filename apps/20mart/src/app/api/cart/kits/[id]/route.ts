import { customerRoute } from '@20mart/server/next';
import { removeKitFromCart } from '@20mart/server/cart';
import { locationFrom } from '../../../../../lib/location-server';
export const DELETE=customerRoute({auth:'optional'},async ({req,customer,guestToken,params})=>({
 cart:await removeKitFromCart(customer?{userId:customer.id}:guestToken?{guestToken}:null,params.id!,locationFrom(req)),
}));
