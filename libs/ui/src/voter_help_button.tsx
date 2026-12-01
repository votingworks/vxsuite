import { Button } from './button.tsx';
import { appStrings } from './ui_strings/index.ts';

export function VoterHelpButton({
  disabled,
  onPress,
}: {
  disabled?: boolean;
  onPress: () => void;
}): JSX.Element {
  return (
    <Button disabled={disabled} icon="Question" onPress={onPress}>
      {appStrings.buttonHelp()}
    </Button>
  );
}
