// Limits on what people can type. Kept in step with LIMITS in server/index.js, which checks them again.
export const LIMITS = {
  name: { min: 1, max: 30 },
  householdName: { min: 1, max: 40 },
  householdId: { max: 9 }, // digits
  username: { min: 3, max: 30 },
  password: { min: 8, max: 40 }, // the maximum isn't shown anywhere; too long is just "not valid"
  choreName: { min: 1, max: 60 },
};

export const PASSWORD_REJECTED = "Password not valid. Password not accepted.";

// Checks a new password and its confirmation; returns an error message, or "" if they're fine
export function newPasswordProblem({ password, confirm }) {
  if (password.length < LIMITS.password.min) return `Password must be at least ${LIMITS.password.min} characters.`;
  if (password.length > LIMITS.password.max) return PASSWORD_REJECTED;
  if (password !== confirm) return "Passwords don't match.";
  return "";
}

// Checks the sign-up form; returns an error message, or "" if it's fine
export function signUpProblem({ name, username, password, confirm }) {
  const n = name.trim();
  if (!n) return "Enter your first name.";
  if (n.length > LIMITS.name.max) return `Your name must be ${LIMITS.name.max} characters or fewer.`;
  if (!/^[a-z0-9._-]{3,30}$/i.test(username.trim())) {
    return "User ID must be 3–30 letters, numbers, dots, dashes or underscores.";
  }
  return newPasswordProblem({ password, confirm });
}
