import { getRelationFieldInfo } from '../src/remult3/relationInfoMember.js'
import type { FieldValidator } from './column-interfaces.js'
import type { ValidateFieldEvent } from './remult3/remult3.js'

/**
 * Class containing various field validators.
 */
export class Validators {
  /**
   * Validator to check if a value is required (not null or empty).
   */
  static required = createValidator<unknown>(
    async (_, e) =>
      !e.valueIsNull() &&
      e.value !== '' &&
      (e.value !== undefined || getRelationFieldInfo(e.metadata) !== undefined),

    'Should not be empty',
  )

  /**
   * Validator to ensure a value is unique in the database.
   */
  static unique = createValidator<unknown>(async (_, e) => {
    if (!e.entityRef)
      throw 'unique validation may only work on columns that are attached to an entity'

    if (e.isBackend() && (e.isNew || e.valueChanged())) {
      return (
        (await e.entityRef.repository.count({
          [e.metadata.key]: e.value,
        })) == 0
      )
    } else return true
  }, 'already exists')
  /**
   * @deprecated use `unique` instead - it also runs only on the backend
   * Validator to ensure a value is unique on the backend.
   */
  static uniqueOnBackend = createValidator<unknown>(async (_, e) => {
    if (e.isBackend() && (e.isNew || e.valueChanged())) {
      return (
        (await e.entityRef.repository.count({
          [e.metadata.key]: e.value,
        })) == 0
      )
    } else return true
  }, Validators.unique.defaultMessage)

  /**
   * Validator to check if a value matches a given regular expression.
   */
  static regex = createValueValidatorWithArgs<string, RegExp>((val, regex) => {
    // a global or sticky regex carries lastIndex over from the previous
    // test, which would make the same validator alternately pass and fail
    regex.lastIndex = 0
    return regex.test(val)
  })
  /**
   * Validator to check if a value is a valid email address.
   */
  static email = createValueValidator<string>(
    (val) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
    'Invalid Email',
  )
  /**
   * Validator to check if a value is a valid URL.
   */
  static url = createValueValidator<string>((val) => {
    try {
      return !!new URL(val)
    } catch {
      return false
    }
  }, 'Invalid Url')
  /**
   * Validator to check if a value is one of the specified values.
   */
  static in: <T>(
    value: readonly T[],
    withMessage?: ValueValidationMessage<T[]>,
  ) => FieldValidator<unknown, T> & {
    withMessage: ValueValidationMessage<T[]>
  } = createValueValidatorWithArgs(
    <T>(val: T, values: T[]) => values.includes(val),
    <T>(values: T[]) =>
      `Value must be one of: ${values
        .map((y) =>
          typeof y === 'object'
            ? (y as any)?.['id'] !== undefined
              ? (y as any)?.['id']
              : y?.toString()
            : y,
        )
        .join(', ')}`,
  ) as any

  /**
   * Validator to check if a value is not null.
   */
  // createValueValidator skips null values, so it can't be used here.
  // `undefined` is allowed on purpose: it means "not loaded / unchanged"
  // (for example a relation that wasn't loaded), not an empty value.
  static notNull = createValidator<unknown>(
    (_, e) => e.value !== null,
    'Should not be null',
  )
  /**
   * Validator to check if a value exists in a given enum.
   */
  static enum = createValueValidatorWithArgs(
    (value, enumObj) => getEnumValues(enumObj as object).includes(value),
    (enumObj) =>
      `Value must be one of ${getEnumValues(enumObj as object).join(', ')}`,
  )
  /**
   * Validator to check if a related value exists in the database. By side-effect it loads relation data so it is directly available in [lifecycle hooks](https://remult.dev/docs/lifecycle-hooks)
   */
  static relationExists = createValidator<unknown>(async (_, e) => {
    if (e.valueIsNull()) return true
    if (!e.isBackend()) return true
    return Boolean(await e.load())
  }, 'Relation value does not exist')

  /**
   * Validator to check if a value is greater than or equal to a minimum value.
   */
  static min = createValueValidatorWithArgs<number, number>(
    (val, minValue) => val >= minValue,
    (minValue) => `Value must be bigger than or equal to ${minValue}`,
  )

  /**
   * Validator to check if a value is less than or equal to a maximum value.
   */
  static max = createValueValidatorWithArgs<number, number>(
    (val, maxValue) => val <= maxValue,
    (maxValue) => `Value must be smaller than or equal to ${maxValue}`,
  )
  /**
   * Validator to check if a string's length is less than or equal to a maximum length.
   */
  static maxLength = createValueValidatorWithArgs<string, number>(
    (val, maxLength) => val.length <= maxLength,
    (maxLength) => `Value must be at most ${maxLength} characters`,
  )
  /**
   * Validator to check if a string's length is greater than or equal to a minimum length.
   */
  static minLength = createValueValidatorWithArgs<string, number>(
    (val, minLength) => val.length >= minLength,
    (maxLength) => `Value must be at least ${maxLength} characters`,
  )

  /**
  * Validator to check if a value is within a specified range.  
  */
  static range = createValueValidatorWithArgs<number, [number, number]>(
    (val: number, [minValue, maxValue]) => val >= minValue && val <= maxValue,
    ([minValue, maxValue]) => `Value must be between ${minValue} and ${maxValue}`,
  )
  static defaultMessage = 'Invalid value'
}

/**
 * Type representing a field validator with an optional message.
 */
export type Validator<valueType> = FieldValidator<unknown, valueType> &
  ((
    message?: ValidationMessage<valueType, undefined>,
  ) => FieldValidator<unknown, valueType>) & {
    defaultMessage: ValidationMessage<valueType, undefined>
    /**
     * @deprecated use (message:string) instead - for example: Validators.required("Is needed")
     */
    withMessage(
      message: ValidationMessage<valueType, undefined>,
    ): FieldValidator<unknown, valueType>
  }

/**
 * Function to create a validator with a custom validation function.
 */
export function createValidator<valueType>(
  validate: (
    entity: any,
    e: ValidateFieldEvent<any, valueType>,
  ) => Promise<boolean | string> | boolean | string,
  defaultMessage?: ValidationMessage<valueType, undefined>,
): Validator<valueType> {
  const validation = async (
    entity: any,
    e: ValidateFieldEvent<any, valueType>,
    message?: ValidationMessage<valueType, undefined>,
  ) => {
    const valid = await validate(entity, e)
    if (typeof valid === 'string' && valid.length > 0) e.error = valid
    else if (!valid)
      e.error =
        (typeof message === 'function' && message(entity, e, undefined)) ||
        (message as string) ||
        (typeof defaultMessage === 'function' &&
          defaultMessage(entity, e, undefined)) ||
        (defaultMessage as string) ||
        Validators.defaultMessage
  }
  const result = (
    entityOrMessage: any,
    e?: ValidateFieldEvent<any, valueType>,
    message?: ValidationMessage<valueType, undefined>,
  ) => {
    if (
      typeof entityOrMessage === 'string' ||
      typeof entityOrMessage === 'function' ||
      (entityOrMessage === undefined && e === undefined)
    ) {
      return async (entity: any, e: any, message: any) =>
        await validation(entity, e, entityOrMessage || message)
    }
    return validation(entityOrMessage, e!, message)
  }
  Object.defineProperty(result, 'defaultMessage', {
    get: () => {
      return defaultMessage
    },
    set: (val) => {
      defaultMessage = val
    },
    enumerable: true,
  })
  //@ts-ignore
  return Object.assign(result, {
    withMessage:
      (message: ValidationMessage<valueType, undefined>) =>
        async (entity: any, e: ValidateFieldEvent<any, valueType>) =>
          result(entity, e, message),
  })
}

/**
 * Function to create a value validator.
 */
export function valueValidator<valueType>(
  validate: (value: valueType) => boolean | string | Promise<boolean | string>,
  defaultMessage?: string,
) {
  return (entity: any, e: ValidateFieldEvent<any, valueType>) =>
    validate(e.value) || defaultMessage || false
}

/**
 * Function to create a value validator with arguments.
 */
export function createValueValidator<valueType>(
  validate: (value: valueType) => boolean | string | Promise<boolean | string>,
  defaultMessage?: ValidationMessage<valueType, undefined>,
) {
  return createValidator<valueType>((_, e) => {
    if (e.value === undefined || e.value === null) return true
    return validate(e.value)
  }, defaultMessage)
}

/**
 * Function to create a value validator with arguments and a custom message.
 */
export function createValueValidatorWithArgs<valueType, argsType>(
  validate: (
    value: valueType,
    args: argsType,
  ) => boolean | string | Promise<boolean | string>,
  defaultMessage?: ValueValidationMessage<argsType>,
): ValidatorWithArgs<valueType, argsType> & {
  defaultMessage: ValueValidationMessage<argsType>
} {
  const result = createValidatorWithArgsInternal<valueType, argsType>(
    (_, e, args) => {
      if (e.value === undefined || e.value === null) return true
      return validate(e.value, args)
    },
    (_, e, args) =>
      (typeof defaultMessage === 'function' && defaultMessage(args)) ||
      (defaultMessage as string) ||
      Validators.defaultMessage,
    true,
  )
  // Object.assign would copy only the getter's current value (not the setter),
  // so a global `Validators.min.defaultMessage = ...` would be ignored.
  return Object.defineProperty(
    (entity: any, e: any) => result(entity, e),
    'defaultMessage',
    {
      get: () => defaultMessage!,
      set: (val) => {
        defaultMessage = val
      },
      enumerable: true,
    },
  ) as ValidatorWithArgs<valueType, argsType> & {
    defaultMessage: ValueValidationMessage<argsType>
  }
}

/**
 * Type representing a validation message that can be a string or a function.
 */
export type ValueValidationMessage<argsType> =
  | string
  | ((args: argsType) => string)

/**
 * Type representing a validation message with additional parameters.
 */
export type ValidationMessage<valueType, argsType> =
  | string
  | ((
    entity: any,
    event: ValidateFieldEvent<any, valueType>,
    args: argsType,
  ) => string)

/**
 * Type representing a validator with arguments.
 */
export type ValidatorWithArgs<valueType, argsType> = (
  args: argsType,
  message?: ValidationMessage<valueType, argsType>,
) => FieldValidator<unknown, valueType>

/**
 * Function to create a validator with arguments and a custom message.
 */
export function createValidatorWithArgs<valueType, argsType>(
  validate: (
    entity: any,
    e: ValidateFieldEvent<any, valueType>,
    args: argsType,
  ) => Promise<boolean | string> | boolean | string,
  defaultMessage: ValidationMessage<valueType, argsType>,
): ValidatorWithArgs<valueType, argsType> & {
  defaultMessage: ValidationMessage<valueType, argsType>
} {
  return createValidatorWithArgsInternal(validate, defaultMessage)
}

function createValidatorWithArgsInternal<valueType, argsType>(
  validate: (
    entity: any,
    e: ValidateFieldEvent<any, valueType>,
    args: argsType,
  ) => Promise<boolean | string> | boolean | string,
  defaultMessage: ValidationMessage<valueType, argsType>,
  isValueValidator = false,
): ValidatorWithArgs<valueType, argsType> & {
  defaultMessage: ValidationMessage<valueType, argsType>
} {
  const result =
    (args: argsType, message?: ValidationMessage<valueType, argsType>) =>
      async (entity: any, e: ValidateFieldEvent<any, valueType>) => {
        const valid = await validate(entity, e, args)
        if (typeof valid === 'string') e.error = valid
        else if (!valid)
          e.error = message
            ? typeof message === 'function'
              ? isValueValidator
                ? (message as any as (args: argsType) => string)(args)
                : message(entity, e, args)
              : message
            : defaultMessage
              ? typeof defaultMessage === 'function'
                ? defaultMessage(entity, e, args)
                : defaultMessage
              : Validators.defaultMessage
      }

  return Object.defineProperty(result, 'defaultMessage', {
    get: () => defaultMessage,
    set: (val) => {
      defaultMessage = val
    },
    enumerable: true,
  }) as ValidatorWithArgs<valueType, argsType> & {
    defaultMessage: ValidationMessage<valueType, argsType>
  }
}

/**
 * Function to get the values of an enum.
 */
export function getEnumValues<theEnum>(enumObj: theEnum) {
  return Object.values(enumObj as object).filter(
    (x) => typeof (enumObj as any)[x as any] !== 'number',
  )
}
