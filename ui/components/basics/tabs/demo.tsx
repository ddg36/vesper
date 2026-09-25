import { useState } from 'preact/hooks';
import { Tabs, TabsList, TabsTrigger, TabsContent } from './Tabs.tsx';

function Draft() {
  const [text, setText] = useState('');
  return <input class="vesper-tabs-demo-input" value={text} placeholder="Type, switch tab, come back" onInput={(e: any) => setText(e.currentTarget.value)} />;
}

export function Demo() {
  return (
    <Tabs defaultValue="account" className="vesper-tabs-demo">
      <TabsList>
        <TabsTrigger value="account">Account</TabsTrigger>
        <TabsTrigger value="password">Password</TabsTrigger>
        <TabsTrigger value="nested">Nested</TabsTrigger>
        <TabsTrigger value="team" disabled>Team</TabsTrigger>
      </TabsList>
      <TabsContent value="account" forceMount>
        <p class="vesper-tabs-demo-text">Kept mounted (forceMount): what you type here survives a tab switch.</p>
        <Draft />
      </TabsContent>
      <TabsContent value="password">
        <p class="vesper-tabs-demo-text">Unmounted while hidden (the default).</p>
      </TabsContent>
      <TabsContent value="nested">
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">Inner A</TabsTrigger>
            <TabsTrigger value="b">Inner B</TabsTrigger>
          </TabsList>
          <TabsContent value="a"><p class="vesper-tabs-demo-text">Inner tabs keep their own state.</p></TabsContent>
          <TabsContent value="b"><p class="vesper-tabs-demo-text">Inner B.</p></TabsContent>
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}
