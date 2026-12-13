import ApplicationManagementBoard from '../components/ApplicationManagementBoard.jsx';

export default function OutingManagement() {
  return (
    <ApplicationManagementBoard
      mode="outing"
      pageTitle="Outing Management"
      pageSubtitle="Review, approve, and track short trainee outing applications with dedicated Outing QR self-service."
      apiSlug="outing-applications"
      qrTitle="OUTING QR"
      qrDescription="Scan this QR code to submit your application."
      appRoute="/trainee-application/outing"
      qrFilename="outing-qr-code.png"
      createButtonLabel="Add Outing Application"
      kpiCards={[
        { key: 'total', label: 'Total Outing Applications', color: '#5B21B6', icon: 'arrowBox' },
        { key: 'pending', label: 'Pending Applications', color: '#D97706', icon: 'alert' },
        { key: 'approved', label: 'Approved Applications', color: '#2563EB', icon: 'checkSquare' },
        { key: 'rejected', label: 'Rejected Applications', color: '#DC2626', icon: 'x' },
        { key: 'outside', label: 'Currently Outside', color: '#7C3AED', icon: 'users' },
        { key: 'returned', label: 'Returned Trainees', color: '#16A34A', icon: 'check' },
        { key: 'overdue', label: 'Overdue Trainees', color: '#B91C1C', icon: 'alert' },
      ]}
      statusOptions={[
        { value: 'PENDING', label: 'Pending' },
        { value: 'APPROVED', label: 'Approved' },
        { value: 'REJECTED', label: 'Rejected' },
        { value: 'OUTSIDE', label: 'Currently Outside' },
        { value: 'RETURNED', label: 'Returned' },
        { value: 'OVERDUE', label: 'Overdue' },
      ]}
    />
  );
}
