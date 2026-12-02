import { expectTypeOf, test } from 'vitest';
import type { z } from 'zod';
import type {
  DoubleFeedDetectionCalibrationConfig,
  Event,
  Message,
  Response,
  Status,
} from './pdictl_protocol.ts';
import type {
  DoubleFeedDetectionCalibrationConfigSchema,
  EventSchema,
  MessageSchema,
  ResponseSchema,
  StatusSchema,
} from './pdictl_schemas.ts';

test('schemas match the types generated from pdictl', () => {
  expectTypeOf<z.output<typeof StatusSchema>>().toEqualTypeOf<Status>();
  expectTypeOf<
    z.output<typeof DoubleFeedDetectionCalibrationConfigSchema>
  >().toEqualTypeOf<DoubleFeedDetectionCalibrationConfig>();
  expectTypeOf<z.output<typeof ResponseSchema>>().toEqualTypeOf<Response>();
  expectTypeOf<z.output<typeof EventSchema>>().toEqualTypeOf<Event>();
  expectTypeOf<z.output<typeof MessageSchema>>().toEqualTypeOf<Message>();
});
