import { Screen } from './screen.tsx';
import { Main } from './main.tsx';
import { H1 } from './typography.tsx';
import {
  type CardInsertionDirection,
  RemoveCardImage,
} from './smart_card_images.tsx';

interface Props {
  productName: string;
  cardInsertionDirection?: CardInsertionDirection;
}

export function RemoveCardScreen({
  productName,
  cardInsertionDirection,
}: Props): JSX.Element {
  return (
    <Screen>
      <Main centerChild>
        <RemoveCardImage cardInsertionDirection={cardInsertionDirection} />
        <H1>Remove card to unlock {productName}</H1>
      </Main>
    </Screen>
  );
}
