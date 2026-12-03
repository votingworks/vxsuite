import { join } from 'node:path';
import { generateFontAwesomeStyles } from '../fonts/generate_font_awesome_styles.ts';

export function main(): void {
  generateFontAwesomeStyles(
    join(import.meta.dirname, '../fonts/font_awesome_styles.ts')
  );
}
