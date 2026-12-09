/** A readable message for a failed API call (our tagged errors all carry `message`). */
export const errorMessage = (error: unknown): string => {
  if (typeof error === "object" && error !== null) {
    if ("_tag" in error && error._tag === "HttpApiSchemaError") {
      return "Some of the values aren't valid."
    }
    if ("message" in error && typeof error.message === "string" && error.message) {
      return error.message
    }
  }
  return "Something went wrong. Please try again."
}
