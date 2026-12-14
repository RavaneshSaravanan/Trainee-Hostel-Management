import ApplicationManagementBoard from '../components/ApplicationManagementBoard.jsx';

export default function LeaveManagement() {
  return (
    <ApplicationManagementBoard
      mode="leave"
      pageTitle="Leave Management"
      pageSubtitle="Track trainee leave OUT / IN movements with automatic QR self-service. No admin approval required."
      apiSlug="leave-applications"
      qrTitle="LEAVE QR"
      qrDescription="Scan this QR code to mark OUT when starting leave and scan the same QR again to mark IN upon return."
      appRoute="/trainee-application/leave"
      qrFilename="leave-qr-code.png"
      createButtonLabel="Record Leave (OUT)"
      kpiCards={[
        { key: 'total', label: 'Total Leave Records', color: '#5B21B6', icon: 'calendarX' },
        { key: 'out', label: 'Currently OUT', color: '#D97706', icon: 'users' },
        { key: 'in', label: 'Returned IN', color: '#16A34A', icon: 'check' },
        { key: 'overdue', label: 'Overdue (Still OUT)', color: '#DC2626', icon: 'alert' },
      ]}
      statusOptions={[
        { value: 'OUT', label: 'Currently OUT' },
        { value: 'IN', label: 'Returned IN' },
      ]}
    />
  );
}
