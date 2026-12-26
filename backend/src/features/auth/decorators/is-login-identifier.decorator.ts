import {
  getLoginIdentifierField,
  STUDENT_LOGIN_PATTERN,
} from '@/features/users/utils/index.js';
import {
  isEmail,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';

export function IsLoginIdentifier(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string): void => {
    registerDecorator({
      name: 'isLoginIdentifier',
      target: object.constructor,
      propertyName,
      options: {
        message: 'identifier must be a school login or an email',
        ...validationOptions,
      },
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string') {
            return false;
          }

          return getLoginIdentifierField(value) === 'email'
            ? isEmail(value)
            : STUDENT_LOGIN_PATTERN.test(value);
        },
      },
    });
  };
}
