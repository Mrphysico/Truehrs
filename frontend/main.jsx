import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Factory,
  Layers,
  HardHat,
  LayoutDashboard,
  Users,
  Building2,
  BriefcaseBusiness,
  MapPin,
  Network,
  Settings,
  CircleHelp,
  PanelLeft,
  ChevronRight,
  ChevronDown,
  ChevronLeft,
  Bell,
  CalendarDays,
  Download,
  Plus,
  UserCheck,
  TreePalm,
  UserPlus,
  Search,
  SlidersHorizontal,
  List,
  LayoutGrid,
  ArrowUpDown,
  Ellipsis,
  X,
  Pencil,
  Check,
  ChevronsUpDown,
} from "lucide-react";
import {
  seed,
  columns,
  types,
  statuses,
  places,
  dateKey,
  download,
} from "./data";
import "@fontsource-variable/inter";
import "./style.css";

import { api, resources, session, employee, liveDefault } from "./api";
import {
  useRemote,
  Feedback,
  Login,
  Account,
  Masters,
  Workflow,
  Organization,
  Overview,
} from "./hr";
import { Modal } from "./modal";
import { MasterList, Salaries, Payroll } from "./payroll";
import { ContractorPortal } from "./contractor";
import { Approvals } from "./approvals";
import { Inbox, ClipboardList, Wallet, ReceiptText } from "lucide-react";
const livePages = {
  Overview: LayoutDashboard,
  Employees: Users,
  "Master list": ClipboardList,
  Departments: Building2,
  Designations: BriefcaseBusiness,
  Contractors: HardHat,
  "Org chart": Network,
  Companies: Building2,
  Plants: Factory,
  Sections: Layers,
};
const pages = {
  Overview: LayoutDashboard,
  Employees: Users,
  Departments: Building2,
  "Job titles": BriefcaseBusiness,
  Locations: MapPin,
  "Org chart": Network,
};
const groups = {
  Departments: "department",
  "Job titles": "title",
  Locations: "location",
};
const empty = {
  department: "",
  title: "",
  location: "",
  type: "",
  status: "",
  manager: "",
};
const unique = (arr) => [...new Set(arr)].sort();
const today = () => dateKey(new Date());
function Avatar({ person: p }) {
  return p.photo != null ? (
    <img className="avatar" alt="" src={"/people/" + p.photo + ".jpg"} />
  ) : (
    <span className="avatar">
      {p.name
        .split(" ")
        .slice(0, 2)
        .map((x) => x[0])
        .join("")}
    </span>
  );
}
function Status({ value }) {
  return (
    <span
      className={"badge s" + (value === "Exited" ? 2 : statuses.indexOf(value))}
    >
      {value}
    </span>
  );
}
const curves = [
  "M0 36 Q9 35 16 27 T32 25 T49 22 T64 20 T82 13 T98 10 L111 3",
  "M0 38 Q10 36 18 29 T34 28 T50 25 T66 19 T84 14 T100 11 L111 4",
  "M0 34 Q9 33 16 24 T32 21 T48 25 T65 18 T82 16 T99 17 L111 9",
  "M0 36 Q9 33 17 24 T34 23 T50 24 T67 15 T83 13 T99 12 L111 3",
];
function Metric({ icon: Icon, label, count, i, onClick }) {
  return (
    <button className={"metric color" + i} onClick={onClick}>
      <span>
        <i>
          <Icon />
        </i>
        {label}
      </span>
      <strong>{count}</strong>
      <svg className="spark" viewBox="0 0 112 48" aria-hidden="true">
        <defs>
          <linearGradient id={"c" + i} x2="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".22" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path fill={"url(#c" + i + ")"} d={curves[i] + "V48H0Z"} />
        <path
          d={curves[i]}
          stroke="currentColor"
          fill="none"
          strokeWidth="2.3"
        />
      </svg>
    </button>
  );
}
function App({ user, connect, portal }) {
  const live = !!user,
    admin = !live || user.role === "ADMIN";
  const [rev, refresh] = useState(0);
  const changed = () => refresh((v) => v + 1);
  const directoryState = useRemote(
    async (signal) => (await api.users(signal)).map(employee),
    [rev],
    live,
  );
  const overview = useRemote(api.overview, [rev], live);
  const org = useRemote(api.tree, [rev], live);

  const [demo, setPeople] = useState(() =>
    live ? [] : JSON.parse(localStorage.getItem("truehrs.people")) || seed(),
  );
  const [page, setPage] = useState("Employees"),
    [modal, show] = useState(""),
    [selected, select] = useState([]),
    [draft, edit] = useState({}),
    [error, fail] = useState("");
  const [query, search] = useState(""),
    [filters, filter] = useState(empty),
    [recent, setRecent] = useState(false),
    [pending, setPending] = useState(empty);
  const [sort, setSort] = useState(["", 1]),
    [grid, view] = useState(false),
    [num, go] = useState(1),
    [limit, size] = useState(10),
    [nav, toggle] = useState(false);
  const [company, rename] = useState(
    () => localStorage.getItem("truehrs.company") || "Acme Inc.",
  );
  const [read, mark] = useState(
    () => localStorage.getItem("truehrs.read") === "yes",
  );
  const people = live ? directoryState.data || [] : demo;
  const kind = page.toLowerCase();
  const master = live && !!resources[kind];
  const options = {
    department: unique(people.map((p) => p.department)),
    location: unique([
      ...(live ? [] : places),
      ...people.map((p) => p.location),
    ]),
    title: unique(people.map((p) => p.title)),
    type: live ? ["Employee", "Contract worker"] : types,
    status: live ? ["Active", "Exited"] : statuses,
  };
  const find = (id) => people.find((p) => p.id === id);
  const start = new Date();
  start.setDate(start.getDate() - 29);
  const isNew = (p) => p.joined >= dateKey(start) && p.joined <= today();
  const rows = people.filter(
    (p) =>
      (!recent || isNew(p)) &&
      Object.entries(filters).every(([k, v]) => !v || p[k] === v) &&
      [p.name, p.email, p.id, p.title, p.department, p.location]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const [key, dir] = sort;
  if (key) rows.sort((a, b) => a[key].localeCompare(b[key]) * dir);
  const begin = (num - 1) * limit,
    visible = rows.slice(begin, begin + limit);
  const reset = () => {
    go(1);
    select([]);
  };
  function open(name = "Employees", values = {}, fresh = false) {
    setPage(name);
    filter({ ...empty, ...values });
    setRecent(fresh);
    search("");
    reset();
    toggle(false);
    show("");
  }
  function profile(p, mode = "Employee profile") {
    edit(p);
    fail("");
    show(mode);
  }
  function save(e) {
    e.preventDefault();
    const data = Object.fromEntries(
      [...new FormData(e.target)].map(([k, v]) => [k, v.trim()]),
    );
    if (Object.entries(data).some(([k, v]) => k !== "manager" && !v))
      return fail("Fill out all required fields.");
    if (
      people.some(
        (p) =>
          p.id !== draft.id &&
          p.email.toLowerCase() === data.email.toLowerCase(),
      )
    )
      return fail("This email is already in use.");
    for (let id = data.manager; id; id = find(id)?.manager)
      if (id === draft.id)
        return fail(
          "Choose a manager outside this employee’s reporting chain.",
        );
    const record = {
      ...draft,
      ...data,
      id: draft.id || "TH-" + (1001 + people.length),
    };
    const next = draft.id
      ? people.map((p) => (p.id === draft.id ? record : p))
      : [record, ...people];
    localStorage.setItem("truehrs.people", JSON.stringify(next));
    setPeople(next);
    setSort(["", 1]);
    open();
    profile(record);
  }
  const activeFilters = Object.entries(filters).filter(([, v]) => v);
  const workforce = overview.data?.workforce;
  const metrics = live
    ? [
        ["Total people", Users, workforce?.totalPeople ?? "—", {}],
        [
          "Active people",
          UserCheck,
          workforce?.activePeople ?? "—",
          { status: "Active" },
        ],
        [
          "Contract workers",
          HardHat,
          workforce?.contractWorkers ?? "—",
          { status: "Active", type: "Contract worker" },
        ],
        [
          "Exited",
          UserPlus,
          workforce?.exitedPeople ?? "—",
          { status: "Exited" },
        ],
      ]
    : [
        ["Total employees", Users, people.length, {}],
        [
          "Active employees",
          UserCheck,
          people.filter((p) => p.status === "Active").length,
          { status: "Active" },
        ],
        [
          "On leave",
          TreePalm,
          people.filter((p) => p.status === "On leave").length,
          { status: "On leave" },
        ],
        ["New hires", UserPlus, people.filter(isNew).length, {}],
      ];
  function groupList(field) {
    return (
      <div className="cards">
        {options[field].map((value) => {
          const members = people.filter((p) => p[field] === value);
          return (
            <button
              className="group"
              key={value}
              onClick={() => open("Employees", { [field]: value })}
            >
              <b>{value}</b>
              <span>{members.length} employees</span>
              <div>
                {members.slice(0, 4).map((p) => (
                  <Avatar key={p.id} person={p} />
                ))}
                <ChevronRight />
              </div>
            </button>
          );
        })}
      </div>
    );
  }
  function tree(p) {
    const reports = people.filter((r) => r.manager === p.id);
    return (
      <li key={p.id}>
        <details open={!p.manager}>
          <summary>
            <Avatar person={p} />
            <button
              onClick={(e) => {
                e.preventDefault();
                profile(p);
              }}
            >
              {p.name}
            </button>
            {p.title}{" "}
            {reports.length > 0 && " · " + reports.length + " direct reports"}
          </summary>
          {reports.length > 0 && <ul>{reports.map(tree)}</ul>}
        </details>
      </li>
    );
  }
  const directory = page === "Employees";
  const all =
    visible.length > 0 && visible.every((p) => selected.includes(p.id));
  return (
    <div className={"app " + (nav ? "toggle" : "")}>
      {nav && (
        <button
          className="shade"
          aria-label="Close menu"
          onClick={() => toggle(false)}
        />
      )}
      <aside>
        <div className="logo">
          <svg width="35" height="36" viewBox="0 0 36 36">
            <path fill="#0d9488" d="M1 7Q1 3 5 3H35L30 12H1Z" />
            <path fill="#0b766c" d="M12 14H23L17 33H7Z" />
            <path fill="#4ac8ad" d="M25 14H31L27 24H22Z" />
          </svg>
          Truehrs
        </div>
        <button
          className="company"
          onClick={() => (live ? open("Companies") : show("Settings"))}
        >
          <i>
            <Building2 />
          </i>
          <b>{live ? "All companies" : company}</b>
          <ChevronsUpDown />
        </button>
        <nav className={live ? "connected" : ""}>
          {Object.entries(live ? livePages : pages).map(([name, Icon], i) => (
            <React.Fragment key={name}>
              {[0, 1, live ? 6 : 5].includes(i) && (
                <small>
                  {i === 0 ? "Main" : i === 1 ? "Workforce" : "Organization"}
                </small>
              )}
              <button
                className={page === name ? "chosen" : ""}
                onClick={() => open(name)}
              >
                <Icon />
                {name}
              </button>
              {live &&
                name === "Overview" &&
                ["ADMIN", "MANAGER"].includes(user.role) && (
                  <button
                    className={page === "Approvals" ? "chosen" : ""}
                    onClick={() => open("Approvals")}
                  >
                    <Inbox />
                    Approvals
                  </button>
                )}
              {live && name === "Contractors" && (
                <button onClick={portal}>
                  <HardHat />
                  Contractor portal
                </button>
              )}
            </React.Fragment>
          ))}
          {live && (
            <>
              <small>Compensation</small>
              {admin && (
                <button
                  className={page === "Salary structures" ? "chosen" : ""}
                  onClick={() => open("Salary structures")}
                >
                  <Wallet />
                  Salary structures
                </button>
              )}
              <button
                className={page === "Payroll" ? "chosen" : ""}
                onClick={() => open("Payroll")}
              >
                <ReceiptText />
                Payroll
              </button>
            </>
          )}
        </nav>
        <footer>
          {[
            ["Settings", Settings],
            ["Help & support", CircleHelp],
          ].map(([label, Icon]) => (
            <button key={label} onClick={() => show(label)}>
              <Icon />
              {label}
            </button>
          ))}
          <button className="account" onClick={() => show("Settings")}>
            <Avatar person={user || { photo: 23 }} />
            <div>
              <b>{user?.name || "Alex Morgan"}</b>
              <span>{user?.role || "HR Admin"}</span>
            </div>
            <ChevronsUpDown />
          </button>
        </footer>
      </aside>
      <main>
        <header className="top">
          <button aria-label="Toggle navigation" onClick={() => toggle(!nav)}>
            <PanelLeft />
          </button>
          <span>
            {["Payroll", "Salary structures"].includes(page)
              ? "Compensation"
              : page === "Org chart"
                ? "Organization"
                : ["Overview", "Approvals"].includes(page)
                  ? "Main"
                  : "Workforce"}
          </span>
          <ChevronRight />
          <b>{page}</b>
          <time>
            <CalendarDays />
            {new Date().toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
          </time>
          <button
            aria-label="Notifications"
            className={read ? "" : "notify"}
            onClick={() => {
              mark(true);
              localStorage.setItem("truehrs.read", "yes");
              show("Notifications");
            }}
          >
            <Bell />
          </button>
        </header>
        <article>
          {live && page === "Approvals" ? (
            <Approvals user={user} people={people} />
          ) : live && page === "Master list" ? (
            <MasterList org={org} />
          ) : live && admin && page === "Salary structures" ? (
            <Salaries people={people} directory={directoryState} />
          ) : live && page === "Payroll" ? (
            <Payroll admin={admin} />
          ) : (
            <>
              <div className="heading">
                <div>
                  <h1>{page}</h1>
                  <p>
                    {directory
                      ? "Manage your employees and their information."
                      : page === "Overview"
                        ? "Your workforce at a glance."
                        : page === "Org chart"
                          ? live
                            ? "Explore companies, plants, sections and departments."
                            : "Explore reporting lines and employee profiles."
                          : master
                            ? "View " + kind + " in your organization."
                            : "Select a group to view its employees."}
                  </p>
                </div>
                <div className="actions">
                  {directory && (
                    <button
                      className="btn"
                      disabled={!rows.length}
                      onClick={() =>
                        download(
                          selected.length
                            ? rows.filter((p) => selected.includes(p.id))
                            : rows,
                        )
                      }
                    >
                      <Download />
                      Export
                      {selected.length ? " (" + selected.length + ")" : ""}
                    </button>
                  )}
                  {admin && !master && (
                    <button
                      className="btn primary"
                      onClick={() =>
                        profile(
                          {
                            joined: today(),
                            status: "Active",
                            type: "Full-time",
                          },
                          "Add employee",
                        )
                      }
                    >
                      <Plus />
                      Add employee
                    </button>
                  )}
                </div>
              </div>
              {(directory || page === "Overview") && (
                <div className="metrics">
                  {metrics.map(([label, icon, count, v], i) => (
                    <Metric
                      key={label}
                      {...{ label, icon, count, i }}
                      onClick={() => open("Employees", v, !live && i === 3)}
                    />
                  ))}
                </div>
              )}
              {live && directory && <Feedback state={overview} />}
              {live && (directory || page === "Overview") && (
                <Feedback state={directoryState} />
              )}
              {live && page === "Overview" && (
                <Overview state={overview} open={open} />
              )}
              {page === "Overview" && <h2>Employees by department</h2>}
              {master ? (
                <Masters
                  key={kind}
                  kind={kind}
                  admin={admin}
                  changed={changed}
                />
              ) : live && page === "Org chart" ? (
                <Organization tree={org} />
              ) : page === "Org chart" ? (
                <ul className="tree">
                  {people.filter((p) => !p.manager).map(tree)}
                </ul>
              ) : !directory ? (
                groupList(groups[page] || "department")
              ) : (
                <section className="panel">
                  <div className="toolbar">
                    <label className="search">
                      <Search />
                      <input
                        type="search"
                        placeholder="Search employees..."
                        value={query}
                        onChange={(e) => {
                          search(e.target.value);
                          reset();
                        }}
                      />
                    </label>
                    {["department", "status"].map((k) => (
                      <label key={k} className="dropdown">
                        {filters[k] ||
                          (k === "department"
                            ? "All departments"
                            : "All statuses")}
                        <ChevronDown />
                        <select
                          aria-label={columns[k]}
                          value={filters[k]}
                          onChange={(e) => {
                            filter({ ...filters, [k]: e.target.value });
                            reset();
                          }}
                        >
                          <option value="">
                            All {k === "status" ? "statuses" : "departments"}
                          </option>
                          {options[k].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                    <button
                      className="btn"
                      onClick={() => {
                        setPending(filters);
                        show("Filters");
                      }}
                    >
                      <SlidersHorizontal />
                      Filters
                    </button>
                    <div className="switch">
                      {[List, LayoutGrid].map((Icon, i) => (
                        <button
                          key={i}
                          aria-label={i ? "Grid view" : "List view"}
                          aria-pressed={grid === !!i}
                          onClick={() => view(!!i)}
                        >
                          <Icon />
                        </button>
                      ))}
                    </div>
                  </div>
                  {(activeFilters.length > 0 || recent) && (
                    <div className="chips">
                      {activeFilters.map(([k, v]) => (
                        <button
                          key={k}
                          onClick={() => {
                            filter({ ...filters, [k]: "" });
                            reset();
                          }}
                        >
                          {v}
                          <X />
                        </button>
                      ))}
                      {recent && (
                        <button
                          onClick={() => {
                            setRecent(false);
                            reset();
                          }}
                        >
                          Hired in last 30 days
                          <X />
                        </button>
                      )}
                      <button onClick={() => open()}>Clear all</button>
                    </div>
                  )}
                  {live &&
                  (directoryState.loading ||
                    directoryState.error) ? null : !rows.length ? (
                    <center>
                      <h2>No employees found</h2>
                      <button className="btn" onClick={() => open()}>
                        Clear search and filters
                      </button>
                    </center>
                  ) : grid ? (
                    <div className="cards">
                      {visible.map((p) => (
                        <button
                          className="group"
                          key={p.id}
                          onClick={() => profile(p)}
                        >
                          <Avatar person={p} />
                          <b>{p.name}</b>
                          <span>
                            {p.title} · {p.department}
                          </span>
                          <Status value={p.status} />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>
                              <input
                                aria-label="Select page"
                                type="checkbox"
                                checked={all}
                                onChange={() =>
                                  select(
                                    all
                                      ? selected.filter(
                                          (id) =>
                                            !visible.some((p) => p.id === id),
                                        )
                                      : unique([
                                          ...selected,
                                          ...visible.map((p) => p.id),
                                        ]),
                                  )
                                }
                              />
                            </th>
                            {Object.keys(columns)
                              .slice(0, 6)
                              .map((k) => (
                                <th key={k}>
                                  <button
                                    onClick={() => {
                                      setSort([k, k === key ? -dir : 1]);
                                      go(1);
                                    }}
                                  >
                                    {columns[k]}
                                    {k === key ? (
                                      dir === 1 ? (
                                        " ↑"
                                      ) : (
                                        " ↓"
                                      )
                                    ) : (
                                      <ArrowUpDown />
                                    )}
                                  </button>
                                </th>
                              ))}
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {visible.map((p) => (
                            <tr key={p.id} onClick={() => profile(p)}>
                              <td onClick={(e) => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  aria-label={"Select " + p.name}
                                  checked={selected.includes(p.id)}
                                  onChange={(e) =>
                                    select(
                                      e.target.checked
                                        ? [...selected, p.id]
                                        : selected.filter((id) => id !== p.id),
                                    )
                                  }
                                />
                              </td>
                              <td>
                                <button className="person">
                                  <Avatar person={p} />
                                  <div>
                                    <b>{p.name}</b>
                                    <span>{p.email}</span>
                                  </div>
                                </button>
                              </td>
                              <td>{p.id}</td>
                              <td>{p.department}</td>
                              <td>{p.title}</td>
                              <td>{p.type}</td>
                              <td>
                                <Status value={p.status} />
                              </td>
                              <td>
                                <button
                                  aria-label={"Actions for " + p.name}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    profile(p, "Employee actions");
                                  }}
                                >
                                  <Ellipsis />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="bottom">
                    Showing {rows.length ? begin + 1 : 0}–
                    {Math.min(begin + limit, rows.length)} of {rows.length}
                    <select
                      aria-label="Rows per page"
                      value={limit}
                      onChange={(e) => {
                        size(+e.target.value);
                        go(1);
                      }}
                    >
                      {[10, 20, 50].map((n) => (
                        <option key={n} value={n}>
                          {n} per page
                        </option>
                      ))}
                    </select>
                    <button
                      aria-label="Previous page"
                      disabled={!begin}
                      onClick={() => go(num - 1)}
                    >
                      <ChevronLeft />
                    </button>
                    {num}
                    <button
                      aria-label="Next page"
                      disabled={begin + limit >= rows.length}
                      onClick={() => go(num + 1)}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                </section>
              )}
            </>
          )}
        </article>
      </main>
      {modal && (
        <Modal title={modal} close={() => show("")}>
          {modal === "Filters" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                filter(pending);
                reset();
                show("");
              }}
            >
              {Object.keys(options).map((k) => (
                <label key={k}>
                  {columns[k]}
                  <select
                    value={pending[k]}
                    onChange={(e) =>
                      setPending({ ...pending, [k]: e.target.value })
                    }
                  >
                    <option value="">All</option>
                    {options[k].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              ))}
              <div className="actions">
                <button
                  className="btn"
                  type="button"
                  onClick={() => setPending(empty)}
                >
                  Reset
                </button>
                <button className="btn primary">Apply filters</button>
              </div>
            </form>
          )}
          {["Employee profile", "Employee actions"].includes(modal) && (
            <>
              <div className="person">
                <Avatar person={draft} />
                <div>
                  <b>{draft.name}</b>
                  <span>{draft.email}</span>
                </div>
              </div>
              {modal === "Employee profile" && (
                <dl>
                  {Object.keys(columns)
                    .filter(
                      (k) =>
                        !["name", "email"].includes(k) &&
                        (!live || k !== "manager"),
                    )
                    .map((k) => (
                      <div key={k}>
                        <dt>{k === "manager" ? "Manager" : columns[k]}</dt>
                        <dd>
                          {k === "manager"
                            ? find(draft.manager)?.name || "None"
                            : draft[k]}
                        </dd>
                      </div>
                    ))}
                  {live &&
                    Object.entries({
                      Section: draft.section?.name,
                      Contractor: draft.contractor?.name,
                      Phone: draft.phone,
                      Consent: draft.consentAt?.slice(0, 10),
                      Exit: draft.exitedAt?.slice(0, 10),
                    }).map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v || "—"}</dd>
                      </div>
                    ))}
                </dl>
              )}
              <div className="actions">
                {modal === "Employee actions" && (
                  <button className="btn" onClick={() => profile(draft)}>
                    View profile
                  </button>
                )}
                {live &&
                  [
                    "History",
                    ...(admin
                      ? draft.active
                        ? ["Transfer or promote", "Exit employee"]
                        : ["Reactivate"]
                      : []),
                  ].map((action) => (
                    <button
                      key={action}
                      className="btn"
                      onClick={() => show(action)}
                    >
                      {action}
                    </button>
                  ))}
                {admin && (
                  <button
                    className="btn primary"
                    onClick={() => profile(draft, "Edit employee")}
                  >
                    <Pencil />
                    Edit employee
                  </button>
                )}
              </div>
            </>
          )}
          {live &&
            [
              "Add employee",
              "Edit employee",
              "Transfer or promote",
              "Exit employee",
              "Reactivate",
              "History",
            ].includes(modal) && (
              <Workflow
                p={draft}
                mode={modal}
                done={() => {
                  changed();
                  open();
                }}
              />
            )}
          {!live && ["Add employee", "Edit employee"].includes(modal) && (
            <form onSubmit={save}>
              {[
                "name",
                "email",
                "department",
                "title",
                "type",
                "status",
                "location",
                "joined",
                "manager",
              ].map((k) => (
                <label key={k}>
                  {k === "manager"
                    ? "Manager (optional)"
                    : k === "name"
                      ? "Full name"
                      : columns[k]}
                  {["type", "status", "manager"].includes(k) ? (
                    <select name={k} defaultValue={draft[k]}>
                      {k === "manager" ? (
                        <>
                          <option value="">None</option>
                          {people
                            .filter((p) => p.id !== draft.id)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                        </>
                      ) : (
                        options[k].map((v) => <option key={v}>{v}</option>)
                      )}
                    </select>
                  ) : (
                    <>
                      <input
                        required
                        name={k}
                        type={
                          k === "email"
                            ? "email"
                            : k === "joined"
                              ? "date"
                              : "text"
                        }
                        defaultValue={draft[k]}
                        list={options[k] ? k : undefined}
                        maxLength="80"
                      />
                      {options[k] && (
                        <datalist id={k}>
                          {options[k].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </datalist>
                      )}
                    </>
                  )}
                </label>
              ))}
              {error && <strong role="alert">{error}</strong>}
              <div className="actions">
                <button className="btn" type="button" onClick={() => show("")}>
                  Cancel
                </button>
                <button className="btn primary">
                  <Check />
                  Save employee
                </button>
              </div>
            </form>
          )}
          {live && modal === "Settings" && <Account user={user} />}
          {!live && modal === "Settings" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const value = e.target.company.value.trim();
                if (value) {
                  rename(value);
                  localStorage.setItem("truehrs.company", value);
                  show("");
                }
              }}
            >
              <label>
                Company name
                <input
                  required
                  pattern=".*\S.*"
                  name="company"
                  maxLength="32"
                  defaultValue={company}
                />
              </label>
              <p>
                This demo stores changes in this browser only. Use sample data.
              </p>
              <div className="actions">
                <button type="button" className="btn" onClick={connect}>
                  Connect API
                </button>
                <button className="btn primary">Save settings</button>
              </div>
            </form>
          )}
          {live && modal === "Help & support" && (
            <p>
              Open a profile for employment history. Administrators can manage
              organization records, transfer or promote staff and record exits.
              The summary charts are illustrative.
            </p>
          )}
          {!live && modal === "Help & support" && (
            <>
              <h3>Managing your directory</h3>
              <p>
                Open an employee to edit their profile. Enter a new department,
                job title or location in the employee form to create a group.
              </p>
              <p>
                Select rows to export specific employees. With no selection,
                Export includes all matching records.
              </p>
              <p>
                New hires joined in the past 30 days. Summary charts are
                illustrative. Changes are saved only in this browser.
              </p>
            </>
          )}
          {modal === "Notifications" && (
            <>
              <p>
                {people.filter(isNew).length} employees joined in the past 30
                days.
              </p>
              <button
                className="btn"
                onClick={() => open("Employees", {}, true)}
              >
                View new hires
              </button>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
function Root() {
  const [user, set] = useState(() => session()?.user);
  const [portalUser, setPortalUser] = useState(null);
  const [connecting, connect] = useState(
    liveDefault || !!user || location.pathname === "/login",
  );
  useEffect(() => {
    const update = () => {
      const current = session()?.user;
      set(current);
      if (!current) setPortalUser(null);
    };
    window.addEventListener("truehrs-session", update);
    return () => window.removeEventListener("truehrs-session", update);
  }, []);
  if (!user && connecting)
    return <Login cancel={!liveDefault ? () => connect(false) : undefined} />;
  if (user?.role === "MEMBER")
    return (
      <section className="login panel memberHome" key={user.id}>
        <Account user={user} />
        <Approvals user={user} />
        <h2>My employment history</h2>
        <Workflow p={{ uid: user.id }} mode="History" />
      </section>
    );
  if (user && (user.role === "CONTRACTOR" || portalUser === user.id))
    return (
      <ContractorPortal
        key={user.id}
        user={user}
        back={() => setPortalUser(null)}
      />
    );
  return (
    <App
      key={user?.id || "demo"}
      user={user}
      connect={() => connect(true)}
      portal={() => setPortalUser(user.id)}
    />
  );
}
createRoot(document.getElementById("root")).render(<Root />);
