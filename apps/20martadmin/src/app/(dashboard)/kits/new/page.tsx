import { redirect } from 'next/navigation';

/** Creating a kit now happens in a dialog on the Kits list. Kept so old links still work. */
export default function NewKitPage() {
  redirect('/kits?edit=new');
}
