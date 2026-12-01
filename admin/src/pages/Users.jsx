import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, apiMessage } from '../api/client.js';
import { formatDate } from '../utils/dateFormatters.js';

export default function Users() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [rechargeUser, setRechargeUser] = useState(null);
  const [confirmAction, setConfirmAction] = useState(null);
  const [customerDialog, setCustomerDialog] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-users', search],
    queryFn: async () => (await api.get('/admin/users', { params: { search } })).data.data.users,
  });
  const action = useMutation({
    mutationFn: async ({ id, type }) => api.post(`/admin/users/${id}/${type}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-users'] }),
  });
  const saveCustomer = useMutation({
    mutationFn: async ({ id, values }) =>
      id ? api.put(`/users/${id}`, values) : api.post('/users', values),
    onSuccess: (_response, variables) => {
      setSuccessMessage(variables.id
        ? 'Customer details updated.'
        : 'Customer created. They can now sign in to Flutter using their email and password.');
      setCustomerDialog(null);
      qc.invalidateQueries({ queryKey: ['admin-users'] });
    },
  });

  function runAction(user, type) {
    if (type === 'approve' || type === 'reset-device') {
      setConfirmAction({ user, type });
      return;
    }
    action.mutate({ id: user.id, type });
  }

  return (
    <section>
      <div className="page-title"><h1>Users / Customers</h1><p>Approve, block, and recharge Flutter app users.</p></div>
      <div className="toolbar">
        <input aria-label="Search users by name, mobile, or username" placeholder="Search name/mobile/username" value={search} onChange={(e) => setSearch(e.target.value)} />
        <button onClick={() => refetch()} disabled={isFetching}>{isFetching ? 'Refreshing...' : 'Refresh'}</button>
        <button className="primary" onClick={() => { saveCustomer.reset(); setSuccessMessage(''); setCustomerDialog({ user: null }); }}>Add Customer</button>
      </div>
      {successMessage && <div className="alert success">{successMessage}</div>}
      <UserAlerts
        isError={isError}
        error={error}
        onRetry={refetch}
        actionError={action.error}
      />
      <UsersTable
        users={data}
        isLoading={isLoading}
        isError={isError}
        onAction={runAction}
        onRecharge={setRechargeUser}
        onEdit={(user) => { saveCustomer.reset(); setSuccessMessage(''); setCustomerDialog({ user }); }}
      />
      {customerDialog && (
        <CustomerModal
          user={customerDialog.user}
          mutation={saveCustomer}
          onClose={() => setCustomerDialog(null)}
          onSave={(values) => saveCustomer.mutate({ id: customerDialog.user?.id, values })}
        />
      )}
      {rechargeUser && <RechargeModal user={rechargeUser} onClose={() => setRechargeUser(null)} />}
      {confirmAction && (
        <ConfirmActionModal
          action={confirmAction}
          onCancel={() => setConfirmAction(null)}
          onConfirm={() => {
            action.mutate({ id: confirmAction.user.id, type: confirmAction.type });
            setConfirmAction(null);
          }}
        />
      )}
    </section>
  );
}

function UserAlerts({ isError, error, onRetry, actionError }) {
  return (
    <>
      {isError && <div className="alert error">Unable to fetch users. {apiMessage(error)} <button onClick={onRetry}>Retry</button></div>}
      {actionError && <div className="alert error">{apiMessage(actionError)}</div>}
    </>
  );
}

function UsersTable({ users, isLoading, isError, onAction, onRecharge, onEdit }) {
  const rows = users || [];
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th>Registered On</th><th>Approval</th><th>Entry Access</th><th>Subscription</th><th>Device Login</th><th>Actions</th></tr></thead>
        <tbody>
          {isLoading && <tr><td colSpan="9">Loading...</td></tr>}
          {!isLoading && !isError && !rows.length && <tr><td colSpan="9">No registered users found.</td></tr>}
          {!isError && rows.map((user) => <UserRow key={user.id} user={user} onAction={onAction} onRecharge={onRecharge} onEdit={onEdit} />)}
        </tbody>
      </table>
    </div>
  );
}

function UserRow({ user, onAction, onRecharge, onEdit }) {
  return (
    <tr>
      <td><strong>{user.fullName}</strong><br /><span className="muted">{user.email}</span></td>
      <td>{user.phoneNumber || '-'}</td>
      <td><Badge value={user.emailVerified ? 'VERIFIED' : 'NOT VERIFIED'} /></td>
      <td>{formatDate(user.createdAt)}</td>
      <td><Badge value={user.approvalStatus} /></td>
      <td><Badge value={user.entryAccessBlocked ? 'BLOCKED' : 'ALLOWED'} /></td>
      <td><Badge value={`${user.accessStatus?.subscriptionType || user.subscriptionType} ${user.accessStatus?.subscriptionStatus || ''}`} /></td>
      <td>{user.activeDeviceIdMasked ? <><Badge value="Active Device" /><br /><span className="muted">{user.activeDeviceIdMasked}</span></> : <Badge value="Not Bound" />}</td>
      <td className="actions">
        <UserActionButtons user={user} onAction={onAction} onRecharge={onRecharge} onEdit={onEdit} />
      </td>
    </tr>
  );
}

function UserActionButtons({ user, onAction, onRecharge, onEdit }) {
  return (
    <>
      <button onClick={() => onEdit(user)}>Edit</button>
      {user.approvalStatus !== 'APPROVED' && <button onClick={() => onAction(user, 'approve')}>Approve</button>}
      {user.entryAccessBlocked ? (
        <button onClick={() => onAction(user, 'unblock')}>Unblock</button>
      ) : (
        user.approvalStatus === 'APPROVED' && <button onClick={() => onAction(user, 'block')}>Block</button>
      )}
      <button onClick={() => onAction(user, 'reset-device')}>Reset Device Login</button>
      <button className="primary" onClick={() => onRecharge(user)}>Recharge</button>
    </>
  );
}

function CustomerModal({ user, mutation, onClose, onSave }) {
  const [form, setForm] = useState({
    fullName: user?.fullName || '',
    ownerName: user?.ownerName || '',
    username: user?.username || '',
    email: user?.email || '',
    phoneNumber: user?.phoneNumber || '',
    password: '',
    confirmPassword: '',
  });
  const [formError, setFormError] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(Boolean(user));

  function suggestUsername(email) {
    const username = email
      .split('@')[0]
      .toLowerCase()
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 40);
    return username.length >= 3 ? username : `${username}user`.slice(0, 40);
  }

  function submit(event) {
    event.preventDefault();
    setFormError('');
    if (form.password) {
      const strongPassword = form.password.length >= 8
        && /[a-z]/.test(form.password)
        && /[A-Z]/.test(form.password)
        && /\d/.test(form.password)
        && /[^A-Za-z0-9]/.test(form.password);
      if (!strongPassword) {
        setFormError('Use at least 8 characters with uppercase, lowercase, a number, and a symbol.');
        return;
      }
      if (form.password !== form.confirmPassword) {
        setFormError('Passwords do not match.');
        return;
      }
    }
    const values = { ...form };
    delete values.confirmPassword;
    if (!values.password) delete values.password;
    onSave(values);
  }

  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={submit}>
        <h2>{user ? 'Edit Customer' : 'Add Customer'}</h2>
        <label>Full Name<input required minLength="2" maxLength="100" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></label>
        <label>Owner / Shop Name<input required minLength="2" maxLength="10" value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} /></label>
        <label>Email Address<input required type="email" value={form.email} onChange={(e) => setForm({
          ...form,
          email: e.target.value,
          username: usernameEdited ? form.username : suggestUsername(e.target.value),
        })} /></label>
        <label>
          Username
          <input
            required
            minLength="3"
            maxLength="40"
            pattern="[A-Za-z0-9_.-]{3,40}"
            value={form.username}
            onChange={(e) => {
              setUsernameEdited(true);
              setForm({ ...form, username: e.target.value });
            }}
          />
        </label>
        <label>Mobile Number<input required type="tel" inputMode="numeric" pattern="[6-9][0-9]{9}" minLength="10" maxLength="10" value={form.phoneNumber} onChange={(e) => setForm({ ...form, phoneNumber: e.target.value })} /></label>
        <label>
          {user ? 'New Password (optional)' : 'Password'}
          <input
            type="password"
            required={!user}
            minLength="8"
            maxLength="128"
            autoComplete="new-password"
            placeholder={user ? 'Leave blank to keep current password' : '8+ characters with upper/lowercase, number and symbol'}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        <label>
          Confirm Password{user ? ' (required when changing password)' : ''}
          <input
            type="password"
            required={!user || Boolean(form.password)}
            minLength="8"
            maxLength="128"
            autoComplete="new-password"
            value={form.confirmPassword}
            onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
          />
        </label>
        {(formError || mutation.error) && <div className="alert error">{formError || apiMessage(mutation.error)}</div>}
        <div className="modal-actions">
          <button type="button" onClick={onClose} disabled={mutation.isPending}>Cancel</button>
          <button className="primary" type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : user ? 'Save Changes' : 'Create Customer'}
          </button>
        </div>
      </form>
    </div>
  );
}

function ConfirmActionModal({ action, onCancel, onConfirm }) {
  const isApprove = action.type === 'approve';
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h2>{isApprove ? 'Approve User?' : 'Reset Device Login?'}</h2>
        <p>{isApprove
          ? `Approve "${action.user.fullName}" and start their trial if it has not started yet?`
          : 'This will sign this account out from its currently registered device and allow login from another device.'}</p>
        <div className="modal-actions">
          <button onClick={onCancel}>Cancel</button>
          <button className="primary" onClick={onConfirm}>{isApprove ? 'Approve' : 'Reset Device'}</button>
        </div>
      </div>
    </div>
  );
}

function RechargeModal({ user, onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ validityDays: 30, amount: 0, startMode: 'FROM_CURRENT_EXPIRY', paymentMode: 'Cash', note: '' });
  const { data: plans } = useQuery({
    queryKey: ['plans-active'],
    queryFn: async () => (await api.get('/admin/plans', { params: { status: 'active' } })).data.data.plans,
  });
  const mutation = useMutation({
    mutationFn: async () =>
      api.post(`/admin/users/${user.id}/recharge`, {
        ...form,
        validityDays: Number(form.validityDays),
        amount: Number(form.amount),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['recharges'] });
      onClose();
    },
  });

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h2>Recharge {user.fullName}</h2>
        <p>Current expiry: {user.subscriptionExpiryDate ? formatDate(user.subscriptionExpiryDate) : 'Not active'}</p>
        <label>Plan<select onChange={(e) => {
          const plan = (plans || []).find((item) => item._id === e.target.value);
          setForm({ ...form, planId: plan?._id, validityDays: plan?.validityDays || form.validityDays, amount: plan?.price ?? form.amount });
        }}><option value="">Custom</option>{(plans || []).map((plan) => <option key={plan._id} value={plan._id}>{plan.name}</option>)}</select></label>
        <label>Validity Days<input type="number" value={form.validityDays} onChange={(e) => setForm({ ...form, validityDays: e.target.value })} /></label>
        <label>Amount<input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
        <label>Start<select value={form.startMode} onChange={(e) => setForm({ ...form, startMode: e.target.value })}><option value="FROM_CURRENT_EXPIRY">From Current Expiry</option><option value="FROM_TODAY">From Today</option></select></label>
        <label>Payment<select value={form.paymentMode} onChange={(e) => setForm({ ...form, paymentMode: e.target.value })}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Other</option></select></label>
        <label>Note<textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
        {mutation.error && <div className="alert error">{apiMessage(mutation.error)}</div>}
        <div className="modal-actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={() => mutation.mutate()}>Activate Recharge</button></div>
      </div>
    </div>
  );
}

function Badge({ value }) {
  return <span className={`badge ${String(value || '').toLowerCase()}`}>{value || '-'}</span>;
}
