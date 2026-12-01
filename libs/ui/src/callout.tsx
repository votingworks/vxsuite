import { styled } from './styled.ts';
import { type IconName, Icons } from './icons.tsx';
import { Card, type CardProps } from './card.tsx';

export interface CalloutProps extends Pick<
  CardProps,
  'color' | 'className' | 'style' | 'children'
> {
  icon?: IconName | JSX.Element;
}

const CalloutCard = styled(Card)`
  > div {
    display: flex;
    gap: 0.5rem;
  }
`;

export function Callout({
  icon,
  children,
  ...cardProps
}: CalloutProps): JSX.Element {
  const iconContent =
    typeof icon === 'string'
      ? (() => {
          const Component = Icons[icon];
          return <Component color={cardProps.color} />;
        })()
      : icon;
  return (
    <CalloutCard {...cardProps}>
      {iconContent}
      {children}
    </CalloutCard>
  );
}
