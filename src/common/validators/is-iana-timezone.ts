import {
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { isValidTimezone } from '../timezone';

/**
 * An IANA zone name the runtime actually knows.
 *
 * Validated against `Intl` rather than a hand-kept list, so it accepts every
 * zone the reports can then cut days on and nothing else. A typo stored here
 * would otherwise sit in the column until it threw from inside a report.
 */
@ValidatorConstraint({ name: 'isIanaTimezone', async: false })
export class IsIanaTimezone implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return typeof value === 'string' && isValidTimezone(value);
  }

  defaultMessage() {
    return 'timezone must be an IANA zone name, e.g. Asia/Kathmandu';
  }
}
