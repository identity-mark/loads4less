// Client auth against the ciam Cognito pool (infra/terraform/cognito.tf) —
// the third, deliberately separate pool from office/crew. Same
// amazon-cognito-identity-js SRP approach as the office app's src/auth.js,
// plus the extra signUp/confirmSignUp/resendConfirmationCode calls that
// pool needs (self-service signup is the whole point of ciam; office
// accounts are admin-created and never call these).

import {
  CognitoUserPool,
  CognitoUser,
  AuthenticationDetails,
  CognitoUserAttribute,
} from "amazon-cognito-identity-js";

const userPool = new CognitoUserPool({
  UserPoolId: import.meta.env.VITE_CIAM_USER_POOL_ID,
  ClientId: import.meta.env.VITE_CIAM_CLIENT_ID,
});

export function signUp(email, password) {
  return new Promise((resolve, reject) => {
    userPool.signUp(
      email,
      password,
      [new CognitoUserAttribute({ Name: "email", Value: email })],
      null,
      (err, result) => (err ? reject(err) : resolve(result))
    );
  });
}

export function confirmSignUp(email, code) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email, Pool: userPool });
    user.confirmRegistration(code, true, (err, result) => (err ? reject(err) : resolve(result)));
  });
}

export function resendConfirmationCode(email) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email, Pool: userPool });
    user.resendConfirmationCode((err, result) => (err ? reject(err) : resolve(result)));
  });
}

export function signIn(email, password) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email, Pool: userPool });
    const details = new AuthenticationDetails({ Username: email, Password: password });
    user.authenticateUser(details, {
      onSuccess: (session) => resolve(sessionToUser(user, session)),
      onFailure: (err) => reject(err),
    });
  });
}

function sessionToUser(user, session) {
  const idToken = session.getIdToken();
  const claims = idToken.decodePayload();
  return {
    email: claims.email || user.getUsername(),
    idToken: idToken.getJwtToken(),
  };
}

export function signOut() {
  const user = userPool.getCurrentUser();
  if (user) user.signOut();
}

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
