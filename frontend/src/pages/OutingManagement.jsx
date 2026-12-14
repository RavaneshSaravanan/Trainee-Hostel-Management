import ApplicationManagementBoard from '../components/ApplicationManagementBoard.jsx';

export default function OutingManagement() {
  return (
    <ApplicationManagementBoard
      mode="outing"
      pageTitle="Outing Management"
      pageSubtitle="Track trainee outing OUT / IN movements with automatic QR self-service. No admin approval required."
      apiSlug="outing-applications"
      qrTitle="OUTING QR"
      qrDescription="Scan this QR code to mark OUT when leaving and scan the same QR again to mark IN upon return."
      appRoute="/trainee-application/outing"
      qrFilename="outing-qr-code.png"
      createButtonLabel="Record Outing (OUT)"
      kpiCards={[
        { key: 'total', label: 'Total Outing Records', color: '#5B21B6', icon: 'arrowBox' },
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
