import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter, CardImage } from './Card.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
 return <Stack gap={4} style="max-width:360px;">
 <Card>
 <CardHeader>
 <CardTitle>Log in to your account</CardTitle>
 <CardDescription>Enter your email to log in</CardDescription>
 <CardAction><Button variant="link" size="sm">Sign up</Button></CardAction>
 </CardHeader>
 <CardContent>
 <Stack gap={3}>
 <Stack gap={1}><label style="font-size:12.5px;color:var(--vesper-text-dim);">Email</label><input type="email" placeholder="you@example.com" class="vesper-card-demo-input" /></Stack>
 <Stack gap={1}><label style="font-size:12.5px;color:var(--vesper-text-dim);">Password</label><input type="password" placeholder="••••••••" class="vesper-card-demo-input" /></Stack>
 </Stack>
 </CardContent>
 <CardFooter><Button variant="primary">Log in</Button><Button variant="outline">Log in with Google</Button></CardFooter>
 </Card>
 <Card>
 <CardImage style="height:140px;" src="https://images.unsplash.com/photo-1615751072497-5f5169febe17?w=600&auto=format&fit=crop&q=60" alt="" />
 <CardHeader><CardTitle>With image</CardTitle><CardDescription>Ahora reusa basics/image + expandible</CardDescription></CardHeader>
 </Card>
 </Stack>;
}
