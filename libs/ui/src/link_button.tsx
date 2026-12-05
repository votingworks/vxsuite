import { useHistory } from 'react-router-dom';
import { forwardRef, type Ref } from 'react';
import { Button, type ButtonProps, type ClickHandler } from './button.tsx';

/**
 * Props for {@link LinkButton}.
 */
export interface LinkButtonProps extends Omit<ButtonProps, 'onPress'> {
  goBack?: boolean;
  primary?: boolean;
  to?: string;
  ref?: Ref<Button<never>>;
}

/**
 * Renders a button that updates navigation, or calls `onPress`.
 */
// oxlint-disable-next-line react/display-name
export const LinkButton = forwardRef(
  (props: LinkButtonProps, ref: Ref<Button<never>>): JSX.Element => {
    const history = useHistory();
    const {
      goBack,
      to,
      // ⬆ filtering out props which are not intrinsic to `<button>` element.
      ...rest
    } = props;
    const handleOnPress: ClickHandler = () => {
      // @coverage-defer
      if (goBack && !to) {
        history.goBack();
      } else if (to && !goBack) {
        history.push(to);
      }
    };
    return (
      <Button<never>
        {...rest} // `children` is just another prop!
        onPress={handleOnPress}
        ref={ref}
      />
    );
  }
);
