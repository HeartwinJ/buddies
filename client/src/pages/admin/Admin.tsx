import { useState, type ReactNode } from 'react';
import { Tabs, UnstyledButton } from '@mantine/core';
import { IconActivity, IconChartBar, IconDoor, IconServer2, IconUsers } from '@tabler/icons-react';
import { navigate } from '../../ui.ts';
import { Brand } from '../../components/Brand.tsx';
import { AccountMenu } from '../../components/account/AccountMenu.tsx';
import { ActivityTab } from './ActivityTab.tsx';
import { PeopleTab } from './PeopleTab.tsx';
import { RoomsTab } from './RoomsTab.tsx';
import { ServerTab } from './ServerTab.tsx';
import { UsageTab } from './UsageTab.tsx';
import './admin.css';

/** The page's sections, in tab order. To add one, add it here. */
const SECTIONS: { id: string; label: string; icon: ReactNode; content: ReactNode }[] = [
  { id: 'people', label: 'People', icon: <IconUsers size={16} />, content: <PeopleTab /> },
  { id: 'rooms', label: 'Rooms', icon: <IconDoor size={16} />, content: <RoomsTab /> },
  { id: 'usage', label: 'Usage', icon: <IconChartBar size={16} />, content: <UsageTab /> },
  { id: 'activity', label: 'Activity', icon: <IconActivity size={16} />, content: <ActivityTab /> },
  { id: 'server', label: 'Server', icon: <IconServer2 size={16} />, content: <ServerTab /> },
];

/** The section in the URL's hash (/admin#activity), so a reload keeps it. */
const fromHash = () => SECTIONS.find((s) => `#${s.id}` === location.hash)?.id ?? SECTIONS[0].id;

export default function Admin() {
  const [tab, setTab] = useState(fromHash);
  const show = (id: string | null) => {
    setTab(id!);
    history.replaceState(null, '', `#${id}`);
  };
  return (
    <div className="page admin-page">
      <header className="appbar">
        <UnstyledButton className="brand" onClick={() => navigate('/')} aria-label="Buddies home">
          <Brand />
        </UnstyledButton>
        <AccountMenu />
      </header>
      <main className="admin">
        <Tabs value={tab} onChange={show} keepMounted={false} variant="pills" radius="xl" className="admin-tabs">
          <div className="admin-top">
            <h1>Admin</h1>
            <Tabs.List>
              {SECTIONS.map((s) => (
                <Tabs.Tab key={s.id} value={s.id} leftSection={s.icon}>
                  {s.label}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </div>
          {SECTIONS.map((s) => (
            <Tabs.Panel key={s.id} value={s.id} className="admin-panel">
              {s.content}
            </Tabs.Panel>
          ))}
        </Tabs>
      </main>
    </div>
  );
}
