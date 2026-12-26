import { seed, teams } from "./data.js";
import assert from "node:assert/strict";
const env = process.env;
assert(new URL(env.DATABASE_URL).host === "127.0.0.1:55432");
let token;
async function call(path, body) {
  const res = await fetch("http://127.0.0.1:4000/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  if (res.status === 204) return;
  const result = await res.json();
  assert(res.ok, path + " " + JSON.stringify(result.error));
  return result;
}
const auth = await call("auth/login", {
  email: env.SEED_ADMIN_EMAIL,
  password: env.SEED_ADMIN_PASSWORD,
});
token = auth.accessToken;
try {
  const org = await call("hr/overview");
  assert(
    org.workforce.totalPeople === 1 &&
      Object.values(org.masters).every((n) => n === 0),
    "Only seed a fresh local database.",
  );
  const rows = seed();
  const { company } = await call("hr/companies", {
    name: "Acme Industries",
    code: "ACME",
  });
  const { contractor } = await call("hr/contractors", {
    name: "Summit Staffing",
    code: "SUM",
    contactName: "Riya Das",
    contactEmail: "staffing@acme.example",
    contractScope: "Production and operations",
    approvedManpower: 30,
  });
  const refs = [];
  for (let i = 0; i < 8; i++) {
    if (i % 4 === 0) {
      const { plant } = await call("hr/plants", {
        name: i ? "West Campus" : "Central Campus",
        companyId: company.id,
        location: i ? "Mumbai" : "Pune",
        code: "P" + i,
      });
      refs.push({ plantId: plant.id });
    }
    const current = refs.at(-1);
    if (i % 2 === 0) {
      const { section } = await call("hr/sections", {
        name: ["Technology", "Corporate", "Commercial", "Delivery"][i / 2],
        plantId: current.plantId,
        code: "S" + i,
      });
      current.sectionId = section.id;
    }
    const { department } = await call("hr/departments", {
      sectionId: current.sectionId,
      code: "D" + i,
      name: teams[i],
    });
    const { designation } = await call("hr/designations", {
      name: rows[i].title,
      code: "J" + i,
      category: teams[i],
    });
    for (let j = i; j < rows.length; j += 8) {
      const p = rows[j],
        contract = p.type === "Contract",
        joinedAt = new Date(p.joined).toISOString();
      const { user } = await call("users", {
        ...current,
        departmentId: department.id,
        designationId: designation.id,
        name: p.name,
        email: p.email,
        employeeCode: p.id,
        employmentType: contract ? "CONTRACT_WORKER" : "EMPLOYEE",
        contractorId: contract ? contractor.id : null,
        joinedAt,
        consentAt: j % 3 === 0 ? null : joinedAt,
      });
      if (p.status === "Inactive")
        await call("users/" + user.id + "/exit", {
          reason: "End of assignment",
        });
    }
  }
  console.log(await call("hr/overview"));
} finally {
  await call("auth/logout", { refreshToken: auth.refreshToken });
}
