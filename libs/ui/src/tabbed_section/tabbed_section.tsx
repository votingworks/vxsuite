import React from 'react';
import { styled } from '../styled.ts';
import { TabBar, type TabInfo } from './tab_bar.tsx';

export interface TabbedSectionProps<Id extends string = string> {
  'aria-label': string;
  tabs: ReadonlyArray<TabConfig<Id>>;
}

export interface TabConfig<Id extends string = string> extends TabInfo<Id> {
  content: React.ReactNode;
}

const Container = styled.div`
  display: flex;
  flex-grow: 1;
  width: 100%;
`;

const Content = styled.div.attrs({ role: 'tabpanel' })`
  flex-grow: 1;
  padding: 0.25rem 0.5rem;
`;

export function TabbedSection<Id extends string = string>(
  props: TabbedSectionProps<Id>
): JSX.Element {
  const { 'aria-label': ariaLabel, tabs } = props;

  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  const [activePaneId, setActivePaneId] = React.useState<Id>(tabs[0]!.paneId);

  const currentTab = tabs.find((t) => t.paneId === activePaneId);

  return (
    <Container>
      <TabBar
        activePaneId={activePaneId}
        aria-label={ariaLabel}
        onChange={setActivePaneId}
        tabs={tabs}
      />
      <Content id={currentTab?.paneId}>{currentTab?.content}</Content>
    </Container>
  );
}
