import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './Accordion.tsx';

const DEMO_ITEMS = [
  {
    value: 'notifications',
    trigger: 'Notification Settings',
    content: 'Manage how you receive notifications. You can enable email alerts for updates or push notifications for mobile devices.',
  },
  {
    value: 'privacy',
    trigger: 'Privacy & Security',
    content: 'Control your privacy settings and security preferences. Enable two-factor authentication, manage connected devices, review active sessions, and configure data sharing preferences.',
  },
  {
    value: 'billing',
    trigger: 'Billing & Subscription',
    content: 'View your current plan, payment history, and upcoming invoices. Update your payment method, change your subscription tier, or cancel your subscription.',
  },
];

export function Demo() {
  return (
    <Accordion multiple defaultValue={['notifications']}>
      {DEMO_ITEMS.map(item => (
        <AccordionItem key={item.value} value={item.value}>
          <AccordionTrigger>{item.trigger}</AccordionTrigger>
          <AccordionContent>{item.content}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
