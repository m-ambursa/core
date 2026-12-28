import { redirect } from 'next/navigation';

// The home address goes to the command centre.
export default function Home() {
  redirect('/command-centre');
}
