declare module 'libphonenumber-js' {
  export type CountryCode = string;

  export interface PhoneNumber {
    country?: CountryCode;
    number: string;
    isValid(): boolean;
    isPossible(): boolean;
  }

  export interface NumberFound {
    number: PhoneNumber;
    startsAt: number;
    endsAt: number;
  }

  export function findPhoneNumbersInText(
    text: string,
    options?:
      | CountryCode
      | { defaultCountry?: CountryCode; defaultCallingCode?: string; extended?: boolean },
  ): NumberFound[];
}
