const base = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/+$/, "");
export const liveDefault =
  import.meta.env.PROD || !!import.meta.env.VITE_API_BASE_URL;
const key = "truehrs.session";
export function session() {
  return JSON.parse(sessionStorage.getItem(key) || "null");
}
function remember(value) {
  if (value) sessionStorage.setItem(key, JSON.stringify(value));
  else sessionStorage.removeItem(key);
  window.dispatchEvent(new Event("truehrs-session"));
}
async function send(path, method, body, token, signal) {
  const csv = path.split("?")[0].endsWith(".csv");
  const headers = { Accept: csv ? "text/csv" : "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(base + path, {
    method,
    headers,
    body: JSON.stringify(body),
    signal: signal || AbortSignal.timeout(20000),
  });
  if (csv && res.ok) {
    if (!res.headers.get("content-type")?.includes("text/csv"))
      throw Error("Expected a CSV file.");
    return res.blob();
  }
  const raw = await res.text();
  let json;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    if (res.ok)
      throw Error("Expected JSON from " + path + ". Check the API base URL.");
  }
  if (!res.ok) {
    const fields = Object.entries(json?.details || {})
      .map(([k, v]) => k + ": " + v)
      .join(" ");
    const message =
      json?.error?.message ||
      json?.error ||
      json?.message ||
      "Request failed (" + res.status + ") for " + path;
    throw Object.assign(Error([message, fields].filter(Boolean).join(" ")), {
      status: res.status,
    });
  }
  return json;
}
export async function login(values) {
  const r = await send("/auth/login", "POST", values);
  if (!r?.accessToken || !r?.user) throw Error("Invalid login response.");
  remember({
    user: r.user,
    accessToken: r.accessToken,
    refreshToken: r.refreshToken,
  });
}
export async function logout() {
  const old = session();
  remember(null);
  if (old?.refreshToken)
    await send("/auth/logout", "POST", { refreshToken: old.refreshToken });
}
let refreshing;
async function request(path, method = "GET", body, signal) {
  const old = session();
  if (!old) throw Error("Sign in to continue.");
  try {
    return await send(path, method, body, old.accessToken, signal);
  } catch (e) {
    if (e.status !== 401) throw e;
    if (session()?.user.id !== old.user.id) throw e;
    if (session().accessToken === old.accessToken) {
      refreshing ??= send("/auth/refresh", "POST", {
        refreshToken: old.refreshToken,
      })
        .then((r) => {
          if (!r?.accessToken) throw Error("Invalid refresh response.");
          if (session()?.accessToken === old.accessToken)
            remember({ ...old, ...r });
        })
        .catch((err) => {
          if (session()?.accessToken === old.accessToken) remember(null);
          throw err;
        })
        .finally(() => {
          refreshing = null;
        });
      await refreshing;
    }
    const next = session();
    if (next?.user.id !== old.user.id) throw e;
    return send(path, method, body, next.accessToken, signal);
  }
}
export const resources = {
  companies: ["Company"],
  plants: ["Plant", "companyId", "companies"],
  sections: ["Section", "plantId", "plants"],
  departments: ["Department", "sectionId", "sections"],
  designations: ["Designation"],
  contractors: ["Contractor", "search"],
};

async function pages(path, filters, signal) {
  const all = [];
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ ...filters, page, limit: 100 });
    const { data, pagination } = await request(
      path + "?" + query,
      "GET",
      undefined,
      signal,
    );
    if (!Array.isArray(data)) throw Error("Invalid list response for " + path);
    all.push(...data);
    if (!data.length || page >= (pagination?.totalPages ?? 1)) return all;
  }
}
const idPath = (id) => "/users/" + encodeURIComponent(id);
const runPath = (id) => "/hr/payroll/runs/" + encodeURIComponent(id);
const query = (values) =>
  new URLSearchParams(
    Object.entries(values).filter(([, v]) => v !== "" && v != null),
  );
export const api = {
  roster: (filters, signal) =>
    request("/hr/master-list?" + query(filters), "GET", undefined, signal),
  rosterCsv: (filters) =>
    request("/hr/master-list/export.csv?" + query(filters)),
  salaries: (signal) =>
    request("/hr/salary-structures", "GET", undefined, signal),
  setSalary: (id, data) =>
    request("/hr/salary-structures/" + encodeURIComponent(id), "PUT", data),
  runPayroll: (body) => request("/hr/payroll/run", "POST", body),
  runs: (signal) => request("/hr/payroll/runs", "GET", undefined, signal),
  run: (id, signal) => request(runPath(id), "GET", undefined, signal),
  setStatus: (id, status) =>
    request(runPath(id) + "/status", "PATCH", { status }),
  payrollCsv: (id) => request(runPath(id) + "/export.csv"),
  async overview(signal) {
    const result = await request("/hr/overview", "GET", undefined, signal);
    if (!result?.workforce || !result?.masters)
      throw Error("Invalid HR overview response.");
    return result;
  },
  async tree(signal) {
    return (await request("/hr/org-tree", "GET", undefined, signal)).data;
  },
  list(kind, value, signal) {
    const field = resources[kind][1];
    return pages(
      "/hr/" + kind,
      field && value ? { [field]: value } : {},
      signal,
    );
  },
  create: (kind, body) => request("/hr/" + kind, "POST", body),
  update: (kind, id, body) =>
    request("/hr/" + kind + "/" + encodeURIComponent(id), "PATCH", body),
  remove: (kind, id) =>
    request("/hr/" + kind + "/" + encodeURIComponent(id), "DELETE"),
  users: (signal) => pages("/users", {}, signal),
  saveUser: (id, body) =>
    request(id ? idPath(id) : "/users", id ? "PATCH" : "POST", body),
  transfer: (id, body) => request(idPath(id) + "/transfer", "POST", body),
  exit: (id, body) => request(idPath(id) + "/exit", "POST", body),
  async history(id, signal) {
    const r = await request(idPath(id) + "/history", "GET", undefined, signal);
    return [...r.data].sort(
      (a, b) => Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt),
    );
  },
};
export function employee(u) {
  return {
    ...u,
    uid: u.id,
    id: u.employeeCode,
    photo: null,
    department: u.department?.name || "—",
    title: u.designation?.name || "—",
    location: u.plant?.name || "—",
    status: u.active ? "Active" : "Exited",
    type:
      u.employmentType === "CONTRACT_WORKER" ? "Contract worker" : "Employee",
    joined: u.joinedAt?.slice(0, 10) || "",
    manager: "",
  };
}

// Contractor accounts inherit their scope from the JWT. HR must choose a contractor.
export function contractorApi(contractorId) {
  const scope = contractorId ? { contractorId } : {};
  const url = (path, filters = {}) => {
    const qs = query({ ...filters, ...scope }).toString();
    return "/contractor/" + path + (qs ? "?" + qs : "");
  };
  const get = (path, signal, filters) =>
    request(url(path, filters), "GET", undefined, signal);
  const write = (path, method, body) => request(url(path), method, body);
  const id = encodeURIComponent;
  return {
    overview: (s) => get("overview", s),
    workers: (s, search = "") =>
      pages(
        "/contractor/workers",
        { ...scope, ...(search ? { search } : {}) },
        s,
      ),
    create: (body) => write("workers", "POST", body),
    update: (worker, body) => write("workers/" + id(worker), "PATCH", body),
    rosters: (s, filters) => get("rosters", s, filters),
    roster: (body) => write("rosters", "POST", body),
    remove: (entry) => write("rosters/" + id(entry), "DELETE"),
    leaves: (s, status) => get("leaves", s, { status }),
    leave: (body) => write("leaves", "POST", body),
    reviewLeave: (leave, body) =>
      write("leaves/" + id(leave) + "/review", "PATCH", body),
    wage: (worker, body) => write("wages/" + id(worker), "PUT", body),
    generate: (body) => write("bills/generate", "POST", body),
    bills: (s) => get("bills", s),
    bill: (bill, s) => get("bills/" + id(bill), s),
    submit: (bill) => write("bills/" + id(bill) + "/submit", "POST", {}),
    reviewBill: (bill, body) =>
      write("bills/" + id(bill) + "/review", "PATCH", body),
    csv: (bill) => get("bills/" + id(bill) + "/export.csv"),
  };
}

export const approvalsApi = {
  sessions: (signal) => pages("/sessions", {}, signal),
  inbox: (signal) => request("/approvals/inbox", "GET", undefined, signal),
  list: (area, filters, signal) =>
    request(
      "/approvals/" + area + "?" + query(filters),
      "GET",
      undefined,
      signal,
    ),
  submit: (body) => request("/approvals/corrections", "POST", body),
  review: (id, body) =>
    request(
      "/approvals/corrections/" + encodeURIComponent(id) + "/review",
      "PATCH",
      body,
    ),
  create: (body) => request("/approvals/flags", "POST", body),
  update: (id, body) =>
    request("/approvals/flags/" + encodeURIComponent(id), "PATCH", body),
  scan: () => request("/approvals/flags/scan", "POST", {}),
};
