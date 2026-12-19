import {
  isEmail,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';

const LOGIN_PATTERN = /^[a-z0-9.]+$/;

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

          return value.includes('@')
            ? isEmail(value)
            : LOGIN_PATTERN.test(value);
        },
      },
    });
  };
}
