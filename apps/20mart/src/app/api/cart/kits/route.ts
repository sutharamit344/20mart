import { customerRoute } from '@20mart/server/next';
import { addKitToCart } from '@20mart/server/cart';
import { locationFrom } from '../../../../lib/location-server';
export const POST=customerRoute({auth:'optional',rateLimit:{key:'cart-kit',limit:30,windowMs:60000}},async ({req,customer,guestToken,setGuestToken})=>{
 const owner=customer?{userId:customer.id}:guestToken?{guestToken}:null;
 const {cart,newGuestToken}=await addKitToCart(owner,await req.json().catch(()=>({})),locationFrom(req));
 if(newGuestToken)setGuestToken(newGuestToken);
 return {cart};
});
