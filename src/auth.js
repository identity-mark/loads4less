// Staff auth against the Cognito user pool provisioned in infra/terraform.
// SRP login via amazon-cognito-identity-js directly (no Hosted UI, no full
// Amplify) — keeps this to what's actually needed: sign in, hold a session,
// hand out a bearer token for API calls, sign out.

import {
  CognitoUserPool,
  CognitoUser,
  AuthenticationDetails,
} from "amazon-cognito-identity-js";

const userPool = new CognitoUserPool({
  UserPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID,
  ClientId: import.meta.env.VITE_COGNITO_CLIENT_ID,
});

export function signIn(email, password) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email, Pool: userPool });
    const details = new AuthenticationDetails({
      Username: email,
      Password: password,
    });

    user.authenticateUser(details, {
      onSuccess: (session) => resolve(sessionToUser(user, session)),
      onFailure: (err) => reject(err),
      // Admin-created accounts (see infra/terraform/README.md) start in
      // FORCE_CHANGE_PASSWORD state — surface that distinctly so the UI can
      // ask for a new password instead of showing a generic auth error.
      newPasswordRequired: () => {
        reject(Object.assign(new Error("NEW_PASSWORD_REQUIRED"), { code: "NEW_PASSWORD_REQUIRED", user }));
      },
    });
  });
}

export function completeNewPassword(user, newPassword) {
  return new Promise((resolve, reject) => {
    user.completeNewPasswordChallenge(newPassword, {}, {
      onSuccess: (session) => resolve(sessionToUser(user, session)),
      onFailure: (err) => reject(err),
    });
  });
}

function sessionToUser(user, session) {
  const idToken = session.getIdToken();
  const claims = idToken.decodePayload();
  return {
    // getUsername() returns Cognito's internal (UUID) username, not the
    // email — because the pool has `username_attributes = ["email"]`,
    // email is an alias for sign-in, not the literal username. The `email`
    // claim on the ID token is the real address.
    email: claims.email || user.getUsername(),
    idToken: idToken.getJwtToken(),
    // cognito:groups is absent entirely for a user in no groups, present as
    // a real array when decoded from the JWT client-side (unlike the
    // stringified form API Gateway's authorizer passes to the Lambda).
    groups: claims["cognito:groups"] || [],
  };
}

export function signOut() {
  const user = userPool.getCurrentUser();
  if (user) user.signOut();
}

// Restores a session on page load, refreshing the ID token if needed.
// Resolves to null if nobody is signed in or the session has expired.
export function getCurrentSession() {
  return new Promise((resolve) => {
    const user = userPool.getCurrentUser();
    if (!user) return resolve(null);

    user.getSession((err, session) => {
      if (err || !session?.isValid()) return resolve(null);
      resolve(sessionToUser(user, session));
    });
  });
}
