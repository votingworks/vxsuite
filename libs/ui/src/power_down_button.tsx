import { useState } from 'react';
import { Button, type ButtonProps } from './button.tsx';
import { Loading } from './loading.tsx';
import { Modal } from './modal.tsx';
import { useSystemCallApi } from './system_call_api.tsx';

export type PowerDownButtonProps = Omit<
  ButtonProps,
  'onPress' | 'value' | 'type'
>;

/**
 * Button that powers down the machine.
 */
export function PowerDownButton(props: PowerDownButtonProps): JSX.Element {
  const [isPoweringDown, setIsPoweringDown] = useState(false);
  const api = useSystemCallApi();
  const powerDownMutation = api.powerDown.useMutation();

  function reboot() {
    setIsPoweringDown(true);
    powerDownMutation.mutate();
  }

  if (isPoweringDown) {
    return <Modal content={<Loading>Powering Down</Loading>} />;
  }
  return (
    <Button {...props} onPress={reboot}>
      Power Down
    </Button>
  );
}
