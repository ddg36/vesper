import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent, CardFooter } from './Card.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={4} style="max-width:360px;">
      <Card>
        <CardHeader>
          <CardTitle>Log in to your account</CardTitle>
          <CardDescription>Enter your email to log in</CardDescription>
          <CardAction>
            <Button variant="link" size="sm">Sign up</Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <Stack gap={3}>
            <Stack gap={1}>
              <label style="font-size:12.5px;color:var(--vesper-text-dim);">Email</label>
              <input type="email" placeholder="you@example.com" class="vesper-card-demo-input" />
            </Stack>
            <Stack gap={1}>
              <label style="font-size:12.5px;color:var(--vesper-text-dim);">Password</label>
              <input type="password" placeholder="••••••••" class="vesper-card-demo-input" />
            </Stack>
          </Stack>
        </CardContent>
        <CardFooter>
          <Button variant="primary">Log in</Button>
          <Button variant="outline">Log in with Google</Button>
        </CardFooter>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>Small size</CardTitle>
          <CardDescription>size="sm" -- same padding and gap, smaller.</CardDescription>
        </CardHeader>
        <CardContent>
          <p style="margin:0;font-size:13px;color:var(--vesper-text-dim);">Sample content.</p>
        </CardContent>
      </Card>

      <Card style="--card-spacing:28px;">
        <CardHeader>
          <CardTitle>Custom spacing</CardTitle>
          <CardDescription>style="--card-spacing:28px" -- sets padding and gap for every section.</CardDescription>
        </CardHeader>
        <CardContent>
          <p style="margin:0;font-size:13px;color:var(--vesper-text-dim);">More room around.</p>
        </CardContent>
      </Card>

      <Card>
        <img class="vesper-card-image" style="height:140px;" src="https://images.unsplash.com/photo-1615751072497-5f5169febe17?w=600&auto=format&fit=crop&q=60" alt="" />
        <CardHeader>
          <CardTitle>With image</CardTitle>
          <CardDescription>Image before the header, bleeding to the edge.</CardDescription>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Edge-to-edge content</CardTitle>
          <CardDescription>A list that touches the card edges.</CardDescription>
        </CardHeader>
        <CardContent className="vesper-card-content-edge vesper-card-content-edge-footer">
          <Stack gap={0} className="vesper-card-demo-list">
            <div class="vesper-card-demo-list-item">Email notifications</div>
            <div class="vesper-card-demo-list-item">Push notifications</div>
            <div class="vesper-card-demo-list-item">Weekly digest</div>
          </Stack>
        </CardContent>
        <CardFooter>
          <Button variant="outline">Save changes</Button>
        </CardFooter>
      </Card>
    </Stack>;
}
