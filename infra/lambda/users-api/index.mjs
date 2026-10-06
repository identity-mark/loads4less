// Loads4Less office-app API — Office user management Lambda (Admin only).
//
// Split out from the Clients/Jobs data Lambda (../data-api) because this
// one only ever talks to Cognito, a public AWS API — it stays outside the
// VPC (same as before the DB was moved to standard RDS), no networking
// changes needed here at all.
//
// Auth: API Gateway's Cognito JWT authorizer has already validated the
// caller before this code runs. Every route here additionally requires the
// caller to be in the "admin" group, checked below — finer-grained than
// the authorizer can do on its own.

import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminEnableUserCommand,
  AdminDisableUserCommand,
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  AdminListGroupsForUserCommand,
} from "@aws-sdk/client-cognito-identity-provider";

const cognito = new CognitoIdentityProviderClient({});
const { OFFICE_USER_POOL_ID } = process.env;

const OFFICE_ROLES = ["admin", "supervisor", "standard", "surveyor"];

function json(statusCode, body) {
  if (body === null) return { statusCode };
  return {
    statusCode,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  return JSON.parse(raw);
}

// The JWT authorizer passes decoded claims through as strings; array-valued
// claims like cognito:groups arrive as e.g. "[admin]" or "admin,standard"
// rather than a real array, so this parses leniently instead of assuming
// either shape.
function callerGroups(event) {
  const raw = event.requestContext?.authorizer?.jwt?.claims?.["cognito:groups"];
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return String(raw)
    .replace(/[[\]"]/g, "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function isAdmin(event) {
  return callerGroups(event).includes("admin");
}

function attr(user, name) {
  return (user.Attributes || user.UserAttributes || []).find((a) => a.Name === name)?.Value ?? null;
}

async function listUsers() {
  const resp = await cognito.send(new ListUsersCommand({ UserPoolId: OFFICE_USER_POOL_ID }));
  const users = resp.Users || [];
  return Promise.all(
    users.map(async (u) => {
      const groupsResp = await cognito.send(
        new AdminListGroupsForUserCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: u.Username })
      );
      return {
        username: u.Username,
        email: attr(u, "email"),
        enabled: u.Enabled,
        status: u.UserStatus,
        groups: (groupsResp.Groups || []).map((g) => g.GroupName),
        created: u.UserCreateDate,
      };
    })
  );
}

async function createUser(body) {
  const email = body.email;
  const role = OFFICE_ROLES.includes(body.role) ? body.role : "standard";
  if (!email) throw Object.assign(new Error("email is required"), { statusCode: 400 });

  await cognito.send(
    new AdminCreateUserCommand({
      UserPoolId: OFFICE_USER_POOL_ID,
      Username: email,
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" },
      ],
    })
  );
  await cognito.send(
    new AdminAddUserToGroupCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: email, GroupName: role })
  );

  return { username: email, email, groups: [role], status: "FORCE_CHANGE_PASSWORD", enabled: true };
}

async function updateUser(username, body) {
  if (body.role !== undefined) {
    if (!OFFICE_ROLES.includes(body.role)) {
      throw Object.assign(new Error(`role must be one of ${OFFICE_ROLES.join(", ")}`), { statusCode: 400 });
    }
    const groupsResp = await cognito.send(
      new AdminListGroupsForUserCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: username })
    );
    const currentGroups = (groupsResp.Groups || []).map((g) => g.GroupName);
    await Promise.all(
      currentGroups
        .filter((g) => g !== body.role)
        .map((g) =>
          cognito.send(
            new AdminRemoveUserFromGroupCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: username, GroupName: g })
          )
        )
    );
    if (!currentGroups.includes(body.role)) {
      await cognito.send(
        new AdminAddUserToGroupCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: username, GroupName: body.role })
      );
    }
  }

  if (body.enabled === true) {
    await cognito.send(new AdminEnableUserCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: username }));
  } else if (body.enabled === false) {
    await cognito.send(new AdminDisableUserCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: username }));
  }

  return { username };
}

async function deleteUser(username) {
  await cognito.send(new AdminDeleteUserCommand({ UserPoolId: OFFICE_USER_POOL_ID, Username: username }));
}

export const handler = async (event) => {
  const routeKey = event.routeKey ?? `${event.requestContext?.http?.method ?? "GET"} ${event.rawPath ?? "/"}`;
  const params = event.pathParameters ?? {};

  try {
    if (!isAdmin(event)) return json(403, { error: "admin only" });

    switch (routeKey) {
      case "GET /users":
        return json(200, await listUsers());

      case "POST /users":
        return json(201, await createUser(parseBody(event)));

      case "PATCH /users/{username}":
        return json(200, await updateUser(params.username, parseBody(event)));

      case "DELETE /users/{username}":
        await deleteUser(params.username);
        return json(204, null);

      default:
        return json(404, { error: "no such route", routeKey });
    }
  } catch (err) {
    console.error(err);
    return json(err.statusCode || 500, { error: err.message || "internal error" });
  }
};
