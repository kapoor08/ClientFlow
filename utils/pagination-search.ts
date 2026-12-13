import { createParser } from "nuqs/server";
import { MAX_PAGE_SIZE, MAX_PAGINATION_OFFSET } from "@/config/pagination";

const boundedInteger = (maximum: number) =>
  createParser({
    parse(value) {
      if (!/^[1-9]\d*$/.test(value)) return null;
      const number = Number(value);
      return Number.isSafeInteger(number) && number <= maximum ? number : null;
    },
    serialize: String,
  });
export const parsePageNumber = boundedInteger(MAX_PAGINATION_OFFSET + 1);
export const parsePageSize = boundedInteger(MAX_PAGE_SIZE);
