import React, { useState, useEffect } from "react";
import { Plus, Pencil, Trash2, RefreshCw, Building2 } from "lucide-react";
import { api, resources, login, logout } from "./api";
import { Modal } from "./modal";

export function useRemote(load, deps, enabled = true) {
  const [result, set] = useState({});
  const [version, reload] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    set({ loading: true });
    load(AbortSignal.any([ctrl.signal, AbortSignal.timeout(30000)]))
      .then((data) => {
        if (!ctrl.signal.aborted) set({ data });
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) set({ error: e.message });
      });
    return () => ctrl.abort();
  }, [...deps, version, enabled]);
  return { ...result, retry: () => reload((v) => v + 1) };
}
export function Feedback({ state }) {
  if (state.error)
    return (
      <div className="notice" role="alert">
        {state.error}
        <button className="btn" onClick={state.retry}>
          <RefreshCw />
          Retry
        </button>
      </div>
    );
  if (state.loading) return <p role="status">Loading…</p>;
  return null;
}
export function Submit({ children, action, label, disabled = false }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const data = Object.fromEntries(
          [...new FormData(e.currentTarget)].map(([k, v]) => [
            k,
            k === "password" ? v : v.trim(),
          ]),
        );
        setBusy(true);
        setError("");
        try {
          await action(data);
        } catch (e) {
          setError(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      {error && <strong role="alert">{error}</strong>}
      <div className="actions">
        <button disabled={busy || disabled} className="btn primary">
          {busy ? "Please wait…" : label}
        </button>
      </div>
    </form>
  );
}
export function Login({ cancel }) {
  return (
    <section className="login panel">
      <h2>Sign in to Truehrs</h2>
      <p>Use your HR account to access the connected workspace.</p>
      <Submit label="Sign in" action={login}>
        <label>
          Email
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
      </Submit>
      {cancel && (
        <button className="btn" onClick={cancel}>
          Back to demo
        </button>
      )}
    </section>
  );
}
export function Account({ user }) {
  return (
    <>
      <p>
        {user.name} · {user.role}
      </p>
      <p>{user.email}</p>
      <button
        className="btn"
        onClick={() =>
          logout().catch(() =>
            alert(
              "Signed out locally. The server could not confirm token revocation.",
            ),
          )
        }
      >
        Sign out
      </button>
    </>
  );
}
const fieldLabel = (k) =>
  k.replace(/Id$/, "").replace(/^./, (s) => s.toUpperCase());
function Choice({
  name,
  items,
  value,
  onChange,
  required = false,
  label = fieldLabel(name),
  placeholder = "Select…",
}) {
  return (
    <label>
      {label}
      <select
        name={name}
        required={required}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{placeholder}</option>
        {items?.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
            {x.code ? " · " + x.code : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Masters({ kind, changed, admin }) {
  const [label, field, parent] = resources[kind];
  const [value, set] = useState(""),
    [record, edit] = useState(null),
    [deleting, remove] = useState(false);
  const [parentId, pick] = useState("");
  const parents = useRemote(
    (signal) => api.list(parent, "", signal),
    [parent],
    !!parent,
  );
  const rows = useRemote(
    (signal) => api.list(kind, value, signal),
    [kind, value],
  );
  function open(row, del = false) {
    edit(row);
    remove(del);
    pick(row[field] ?? row[parent ? field.slice(0, -2) : ""]?.id ?? value);
  }
  async function save(values) {
    const body = normalize(values, record);
    if (deleting) await api.remove(kind, record.id);
    else if (record.id != null) await api.update(kind, record.id, body);
    else await api.create(kind, body);
    edit(null);
    rows.retry();
    changed();
  }
  return (
    <section className="panel master">
      <div className="toolbar">
        {parent && (
          <Choice
            name={field}
            items={parents.data}
            value={value}
            onChange={set}
            placeholder={"All " + parent}
          />
        )}
        {kind === "contractors" && (
          <input
            className="search"
            type="search"
            placeholder="Search contractors"
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        )}
        {admin && (
          <button className="btn primary" onClick={() => open({})}>
            <Plus />
            Add {label.toLowerCase()}
          </button>
        )}
      </div>
      <Feedback state={parents} />
      <Feedback state={rows} />
      {rows.data?.map((row) => (
        <div key={row.id} className="masterRow">
          <i>
            <Building2 />
          </i>
          <div>
            <b>{row.name}</b>
            <p>
              {[
                row.code,
                parent &&
                  (row[field.slice(0, -2)]?.name ||
                    parents.data?.find((p) => p.id === row[field])?.name),
                row.location,
                row.level,
                row.category,
                row.contactName,
                row.contactEmail,
                row.contactPhone,
                row.active ? "Active" : "Inactive",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          {admin && (
            <>
              <button aria-label={"Edit " + row.name} onClick={() => open(row)}>
                <Pencil />
              </button>
              <button
                aria-label={"Delete " + row.name}
                onClick={() => open(row, true)}
              >
                <Trash2 />
              </button>
            </>
          )}
        </div>
      ))}
      {rows.data?.length === 0 && <p>No matching {kind}.</p>}
      {record && (
        <Modal
          title={
            (deleting ? "Delete " : record.id != null ? "Edit " : "Add ") +
            label.toLowerCase()
          }
          close={() => edit(null)}
        >
          <Submit
            label={deleting ? "Confirm delete" : "Save " + label.toLowerCase()}
            action={save}
          >
            {deleting ? (
              <p>
                Delete {record.name}? This permanently deletes the record
                {["companies", "plants", "sections"].includes(kind)
                  ? " and all nested organization units"
                  : ""}
                . Affected employee assignments will be cleared.
              </p>
            ) : (
              <>
                {parent && (
                  <Choice
                    name={field}
                    required
                    items={parents.data}
                    value={parentId}
                    onChange={pick}
                  />
                )}
                {["name", "code", ...(extra[kind] || [])].map((k) => (
                  <Field
                    key={k}
                    k={k}
                    record={record}
                    max={
                      kind === "designations" && k === "name" ? 120 : undefined
                    }
                  />
                ))}
                <label>
                  Status
                  <select
                    name="active"
                    defaultValue={String(record.active ?? true)}
                  >
                    <option value="true">Active</option>
                    <option value="false">Inactive</option>
                  </select>
                </label>
              </>
            )}
          </Submit>
        </Modal>
      )}
    </section>
  );
}
const levels = ["companies", "plants", "sections", "departments"];
export function Organization({ tree }) {
  function branch(nodes, depth = 0) {
    return (
      <ul>
        {nodes.map((node) => {
          const children = node[levels[depth + 1]] || [];
          return (
            <li key={node.id}>
              {children.length ? (
                <details open={depth === 0}>
                  <summary>
                    {node.name} · {children.length} {levels[depth + 1]}
                  </summary>
                  {branch(children, depth + 1)}
                </details>
              ) : (
                node.name
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className="tree">
      <Feedback state={tree} />
      {tree.data?.length === 0 ? "No companies yet." : branch(tree.data || [])}
    </div>
  );
}
export function Overview({ state, open }) {
  const data = state.data;
  const totals = data?.workforce;
  const masters = data?.masters || {};
  return (
    <>
      <Feedback state={state} />
      {data && (
        <div className="panel summary">
          {Object.entries({
            people: totals.totalPeople,
            active: totals.activePeople,
            employees: totals.employees,
            contractWorkers: totals.contractWorkers,
            exited: totals.exitedPeople,
            consented: totals.consentedPeople,
          }).map(([key, v]) => (
            <div key={key}>
              {key === "contractWorkers" ? "Contract workers" : fieldLabel(key)}
              <b>{v ?? "—"}</b>
            </div>
          ))}
          {Object.keys(resources).map((k) => (
            <button key={k} onClick={() => open(fieldLabel(k))}>
              {fieldLabel(k)}
              <b>{masters[k] ?? "—"}</b>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

const extra = {
  plants: ["location"],
  designations: ["level", "category"],
  contractors: [
    "contactName",
    "contactEmail",
    "contactPhone",
    "contractScope",
    "validFrom",
    "validUntil",
    "approvedManpower",
  ],
};
const lengths = {
  name: 160,
  code: 40,
  location: 200,
  level: 60,
  category: 60,
  contactName: 120,
  contactPhone: 40,
  contractScope: 500,
  phone: 40,
  reason: 500,
  employeeCode: 64,
};
const dates = [
  "validFrom",
  "validUntil",
  "exitedAt",
  "effectiveAt",
  "joinedAt",
];
function Field({ k, record, max }) {
  const required = ["name", "code", "employeeCode", "email"].includes(k);
  const type = dates.includes(k)
    ? "date"
    : k.toLowerCase().includes("email")
      ? "email"
      : k === "approvedManpower"
        ? "number"
        : "text";
  const label =
    {
      employeeCode: "Employee ID",
      joinedAt: "Join date",
      exitedAt: "Exit date",
      effectiveAt: "Effective date",
    }[k] ||
    fieldLabel(k).replace(
      /([a-z])([A-Z])/g,
      (_, a, b) => a + " " + b.toLowerCase(),
    );
  return (
    <label>
      {label}
      <input
        required={required}
        name={k}
        type={type}
        maxLength={max ?? lengths[k]}
        min={type === "number" ? 0 : undefined}
        defaultValue={
          type === "date" ? record[k]?.slice(0, 10) : (record[k] ?? "")
        }
      />
    </label>
  );
}
function normalize(values, record) {
  const body = {};
  for (const [key, v] of Object.entries(values)) {
    if (key === "companyId" && "plantId" in values) continue;
    if (["name", "code", "employeeCode"].includes(key) && !v)
      throw Error("Required fields cannot be blank.");
    if (dates.includes(key) && v === record[key]?.slice(0, 10)) continue;
    if (!v && !record[key] && record[key] !== 0) continue;
    body[key] = !v
      ? null
      : dates.includes(key)
        ? new Date(v).toISOString()
        : key === "active"
          ? v === "true"
          : key === "approvedManpower"
            ? Number(v)
            : v;
  }
  const merged = { ...record, ...body };
  if (
    merged.validFrom &&
    merged.validUntil &&
    Date.parse(merged.validFrom) >= Date.parse(merged.validUntil)
  )
    throw Error("Valid from must be before valid until.");
  return body;
}
function Assignment({ p, tree, designations, contractors }) {
  const [companyId, company] = useState(
    tree.find((c) => c.plants.some((x) => x.id === p.plantId))?.id || "",
  );
  const [plantId, plant] = useState(p.plantId || ""),
    [sectionId, section] = useState(p.sectionId || ""),
    [departmentId, department] = useState(p.departmentId || "");
  const [designationId, designation] = useState(p.designationId || ""),
    [contractorId, contractor] = useState(p.contractorId || "");
  const plants = tree.find((c) => c.id === companyId)?.plants || [];
  const sections = plants.find((x) => x.id === plantId)?.sections || [];
  const departments =
    sections.find((x) => x.id === sectionId)?.departments || [];
  const resetSection = (v) => {
    section(v);
    department("");
  };
  const resetPlant = (v) => {
    plant(v);
    resetSection("");
  };
  return (
    <>
      {[
        [
          "companyId",
          tree,
          companyId,
          (v) => {
            company(v);
            resetPlant("");
          },
        ],
        ["plantId", plants, plantId, resetPlant],
        ["sectionId", sections, sectionId, resetSection],
        ["departmentId", departments, departmentId, department],
        ["designationId", designations, designationId, designation],
        ["contractorId", contractors, contractorId, contractor],
      ].map(([name, items, value, onChange]) => (
        <Choice
          key={name}
          {...{ name, items, value, onChange }}
          placeholder="None"
        />
      ))}
    </>
  );
}
export function Workflow({ p, mode, done }) {
  const transfer = mode === "Transfer or promote",
    exit = mode === "Exit employee",
    reactivate = mode === "Reactivate",
    history = mode === "History",
    create = mode === "Add employee";
  const needsOrg = create || transfer;
  const refs = useRemote(
    (signal) =>
      Promise.all([
        api.tree(signal),
        api.list("designations", "", signal),
        api.list("contractors", "", signal),
      ]),
    [],
    needsOrg,
  );
  const events = useRemote(
    (signal) => api.history(p.uid, signal),
    [p.uid],
    history,
  );
  if (history)
    return (
      <>
        <Feedback state={events} />
        {events.data?.length === 0 && <p>No employment events.</p>}
        {events.data?.map((e) => (
          <div key={e.id} className="event">
            <b>{fieldLabel(e.eventType.toLowerCase())}</b>
            <p>{new Date(e.effectiveAt).toLocaleString()}</p>
            {e.reason && <p>{e.reason}</p>}
          </div>
        ))}
      </>
    );
  async function save(values) {
    const body = normalize(values, p);
    if (transfer) {
      for (const k of Object.keys(body))
        if (k.endsWith("Id") && body[k] === p[k]) delete body[k];
      await api.transfer(p.uid, body);
    } else if (exit) await api.exit(p.uid, body);
    else
      await api.saveUser(
        p.uid,
        reactivate ? { active: true, exitedAt: null } : body,
      );
    done();
  }
  return (
    <>
      <Feedback state={refs} />
      <Submit
        disabled={needsOrg && !refs.data}
        action={save}
        label={
          exit
            ? "Confirm exit"
            : transfer
              ? "Save change"
              : reactivate
                ? "Confirm reactivation"
                : "Save employee"
        }
      >
        {exit || reactivate ? (
          <p>
            {reactivate ? "Reactivate" : "Immediately deactivate"} {p.name}?
            This will be recorded in employment history.
          </p>
        ) : transfer ? (
          <label>
            Event
            <select name="eventType">
              <option value="TRANSFERRED">Transfer</option>
              <option value="PROMOTED">Promotion</option>
            </select>
          </label>
        ) : (
          <>
            {["name", "employeeCode", "email", "phone", "joinedAt"].map((k) => (
              <Field
                key={k}
                k={k}
                record={p}
                max={k === "name" ? 120 : undefined}
              />
            ))}
            <label>
              Employment type
              <select name="employmentType" defaultValue={p.employmentType}>
                <option value="EMPLOYEE">Employee</option>
                <option value="CONTRACT_WORKER">Contract worker</option>
              </select>
            </label>
          </>
        )}
        {needsOrg && refs.data && (
          <Assignment
            p={p}
            tree={refs.data[0]}
            designations={refs.data[1]}
            contractors={refs.data[2]}
          />
        )}
        {(transfer || exit) && (
          <>
            <Field k={exit ? "exitedAt" : "effectiveAt"} record={{}} />
            <Field k="reason" record={{}} />
          </>
        )}
      </Submit>
    </>
  );
}
