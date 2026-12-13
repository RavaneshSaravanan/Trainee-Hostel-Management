import ApplicationManagementBoard from '../components/ApplicationManagementBoard.jsx';

export default function PermanentVacateManagement() {
  return (
    <ApplicationManagementBoard
      mode="permanent-vacate"
      pageTitle="Permanent Vacate Management"
      pageSubtitle="Manage permanent vacate applications and final room clearance while preserving all historical trainee records."
      apiSlug="permanent-vacate-applications"
      qrTitle="PERMANENT VACATE QR"
      qrDescription="Scan this QR code to submit your application."
      appRoute="/trainee-application/permanent-vacate"
      qrFilename="permanent-vacate-qr-code.png"
      createButtonLabel="Add Permanent Vacate Application"
      kpiCards={[
        { key: 'total', label: 'Total Applications', color: '#5B21B6', icon: 'doorExit' },
        { key: 'pending', label: 'Pending Applications', color: '#D97706', icon: 'alert' },
        { key: 'approved', label: 'Approved Applications', color: '#2563EB', icon: 'checkSquare' },
        { key: 'rejected', label: 'Rejected Applications', color: '#DC2626', icon: 'x' },
        { key: 'completed', label: 'Completed Permanent Vacates', color: '#16A34A', icon: 'check' },
      ]}
      statusOptions={[
        { value: 'PENDING', label: 'Pending' },
        { value: 'APPROVED', label: 'Approved' },
        { value: 'REJECTED', label: 'Rejected' },
        { value: 'COMPLETED', label: 'Completed' },
      ]}
    />
  );
}
