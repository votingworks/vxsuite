import type React from 'react';
import { styled } from '../styled.ts';

import { AUDIO_ONLY_STYLES } from '../global_styles.tsx';

const Container = styled.span`
  ${AUDIO_ONLY_STYLES}
`;

export type AudioOnlyProps = React.HTMLAttributes<HTMLSpanElement>;

export function AudioOnly(props: AudioOnlyProps): JSX.Element {
  return <Container {...props} />;
}
